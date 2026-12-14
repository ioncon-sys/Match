/**
 * Superstore Ad Match rules and the matcher. Pure functions, tested in Node.
 *
 * A flyer item is counted only when every rule passes. Anything unclear is
 * rejected with a plain-English reason, never silently counted.
 *
 * Flyer item shape (normalised by Flipp.js):
 *   { id, store, name, description, price, preText, postText, saleStory,
 *     validFrom: 'YYYY-MM-DD', validTo: 'YYYY-MM-DD', url, online }
 * Product shape (the exact Superstore item we chose):
 *   { name, brand, sizeText, size: {base,min,max} | null, superstorePrice }
 */

var RULES = {
  member: /\b(members?|membership|rewards|more rewards|scene|points?|optimum|loyalty|card ?holders?|with card|app only|in app|digital coupon|coupon|clip|e ?coupon|personali[sz]ed)\b/,
  multiBuy: /(\b\d+\s*(for|\/)\s*\$?\d)|\bbuy\s*\d|\bbuy one\b|\bbogo\b|\bget\s*(one|\d)\s*free\b|\bwhen you buy\b|\bmix (and|&) match\b|\b\d+\s*or more\b|\bmin(imum)? purchase\b/,
  clearance: /\b(clearance|final sale|manager s? special|discontinued)\b/,
  online: /\b(online only|online exclusive|web only|online price|delivery only|pickup only)\b/,
  perWeight: /(\/\s*(lb|kg|100\s*g)\b)|\bper\s*(lb|kg|pound|100\s*g)\b|\b(lb|kg)\s*\.?$/,
  fromPrice: /^\s*(from|starting at|starting from|as low as|up to)\b/i,
  percentOff: /%|\bper ?cent\b|\bpercent\b/
};

/**
 * Check the price wording against the Ad Match exclusions.
 * Returns a list of reasons this price can't be matched (empty = OK).
 */
function priceTextProblems(fi, opts) {
  opts = opts || {};
  var reasons = [];
  var pre = norm(fi.preText), post = norm(fi.postText), story = norm(fi.saleStory);
  var all = [pre, post, story, norm(fi.name), norm(fi.description)].join(' | ');

  if (fi.online) reasons.push('online-only price');
  if (fi.price === null || fi.price === undefined || isNaN(fi.price) || fi.price <= 0) {
    var raw = [fi.preText, fi.postText, fi.saleStory, fi.name, fi.description].join(' ');
    reasons.push(RULES.percentOff.test(raw) ? 'percent off, no final price' : 'no price shown');
  }
  if (RULES.member.test(all)) reasons.push('member, loyalty or coupon price');
  if (!opts.allowMultiBuy && (/^\s*\d+\s*(for|\/)/i.test(fi.preText || '') || RULES.multiBuy.test(pre) || RULES.multiBuy.test(story) || RULES.multiBuy.test(post))) {
    reasons.push('multi-buy price (e.g. 2 for $5)');
  }
  if (RULES.clearance.test(all)) reasons.push('clearance');
  if (RULES.online.test(all)) reasons.push('online-only price');
  if (RULES.fromPrice.test(fi.preText || '')) reasons.push('"from" price, only some sizes');
  if (!opts.allowPerWeight && (RULES.perWeight.test(post) || RULES.perWeight.test(pre))) {
    reasons.push('priced by weight (/lb or /kg)');
  }
  return dedupe(reasons);
}

function dedupe(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

/**
 * Is this flyer item the identical product? Returns {ok, reasons, notes}.
 * Rules: same brand, same item words, same size. Unknown size = not counted.
 */
function identityCheck(product, fi) {
  var reasons = [], notes = [];
  var text = norm(fi.name + ' ' + (fi.description || ''));
  var textTokens = text.split(' ');

  var brandTok = tokens(product.brand);
  if (brandTok.length) {
    var missing = brandTok.filter(function (t) { return textTokens.indexOf(t) < 0; });
    if (missing.length) reasons.push('different or unnamed brand');
  }

  var desc = tokens(product.name).filter(function (t) { return brandTok.indexOf(t) < 0; });
  if (!brandTok.length && !product.unbranded) {
    // No brand on our product: a branded ad is a different item.
    var adBrand = guessBrand(fi.name, desc);
    if (adBrand) reasons.push('ad is a branded product (' + adBrand + ')');
  }
  if (desc.length) {
    var adWords = tokens(fi.name + ' ' + (fi.description || '')).filter(function (t) { return brandTok.indexOf(t) < 0; });
    var has = function (list, t) { return list.indexOf(t) >= 0 || list.indexOf(t + 's') >= 0 || list.indexOf(t.replace(/s$/, '')) >= 0; };
    var missing = desc.filter(function (t) { return !has(adWords, t); });
    var extra = adWords.filter(function (t) { return !has(desc, t); });
    var cover = (desc.length - missing.length) / desc.length;
    var headNoun = desc[desc.length - 1];
    if (cover >= 0.6 && extra.length <= 1) {
      if (missing.length) notes.push('ad wording is shorter, check it is this variety');
    } else if (!extra.length && has(adWords, headNoun)) {
      // Ad says "Robin Hood Flour", ours is "Robin Hood All Purpose Flour".
      notes.push('ad wording is shorter, check it is this variety');
    } else {
      reasons.push('different product (' + (extra.length ? 'ad says ' + extra.join(' ') : missing.join(', ') + ' not in ad') + ')');
    }
  }

  if (product.size) {
    var sizes = parseSizes(fi.name + ' ' + (fi.description || '') + ' ' + (fi.postText || ''));
    if (!sizes.length) {
      reasons.push('size not shown in ad, check by hand');
    } else {
      var exact = sizes.some(function (s) { return s.min === s.max && sameSize(product.size, s); });
      var inRange = !exact && sizes.some(function (s) { return s.min !== s.max && sizeInRange(product.size, s); });
      if (inRange) notes.push('ad covers a size range');
      if (!exact && !inRange) reasons.push('different size (ad: ' + sizes.map(formatSize).join(', ') + ')');
    }
  }
  if (/\bselected\b|\bassorted\b|\bvarieties\b/.test(text)) notes.push('selected varieties, check yours is included');
  return { ok: reasons.length === 0, reasons: reasons, notes: notes };
}

/** Is this store on the enabled Ad Match competitor list? */
function storeAllowed(store, competitors) {
  var s = norm(store).replace(/ /g, '');
  for (var i = 0; i < competitors.length; i++) {
    var c = competitors[i];
    var k = norm(c.name).replace(/ /g, '');
    if (k && (s.indexOf(k) >= 0 || k.indexOf(s) >= 0)) return c.match ? 'yes' : 'no';
  }
  return 'unknown';
}

function isSuperstore(store) {
  return norm(store).replace(/ /g, '').indexOf('superstore') >= 0;
}

/**
 * Date check against today and the next shopping day.
 * Returns {state: 'ok'|'early'|'later'|'expired', note}.
 */
function dateCheck(fi, today, shopDay) {
  if (!fi.validFrom || !fi.validTo) return { state: 'expired', note: 'no valid dates on ad' };
  if (fi.validTo < today) return { state: 'expired', note: 'ad expired ' + prettyDay(fi.validTo) };
  if (fi.validFrom <= shopDay && fi.validTo >= shopDay) return { state: 'ok', note: '' };
  if (fi.validFrom > shopDay) return { state: 'later', note: 'ad starts ' + prettyDay(fi.validFrom) };
  // Valid now-ish but ends before the next shopping day.
  return { state: 'early', note: 'ends ' + prettyDay(fi.validTo) + ', before your ' + prettyDay(shopDay) + ' trip' };
}

/**
 * Find the best Ad Match for one product.
 * ctx: { today, shopDay, competitors: [{name, match, confirmed}], allowMultiBuy, allowPerWeight }
 * Returns { best, early, superstoreSale, considered: [{fi, reasons, notes, date}] }
 *   best  = cheapest counted match valid on the shopping day
 *   early = cheaper counted match that ends before the shopping day (if any)
 */
function findBestMatch(product, flyerItems, ctx) {
  var considered = [], okNow = [], okEarly = [], ssSale = null;
  flyerItems.forEach(function (fi) {
    var reasons = [], notes = [];
    var date = dateCheck(fi, ctx.today, ctx.shopDay);
    var id = identityCheck(product, fi);
    var priceProblems = priceTextProblems(fi, ctx);

    if (isSuperstore(fi.store)) {
      // Superstore's own flyer: no match needed, but same identity and date rules.
      if (id.ok && date.state === 'ok' && priceProblems.filter(function (r) { return r !== 'multi-buy price (e.g. 2 for $5)'; }).length === 0) {
        if (!ssSale || fi.price < ssSale.price) ssSale = fi;
      }
      return;
    }

    var allowed = storeAllowed(fi.store, ctx.competitors || []);
    if (allowed === 'no') reasons.push('Superstore does not match ' + fi.store);
    if (allowed === 'unknown') reasons.push(fi.store + ' not on competitor list');
    reasons = reasons.concat(id.reasons, priceProblems);
    notes = notes.concat(id.notes);
    if (date.state === 'expired' || date.state === 'later') reasons.push(date.note);
    if (date.state === 'early') notes.push(date.note);

    var shelf = lowestSuperstorePrice(product, ssSale);
    if (!reasons.length && shelf !== null && fi.price >= shelf) reasons.push('not cheaper than Superstore');

    considered.push({ fi: fi, reasons: reasons, notes: notes, date: date.state });
    if (!reasons.length) (date.state === 'ok' ? okNow : okEarly).push({ fi: fi, notes: notes });
  });

  // Re-check "not cheaper" now that we know Superstore's own sale price.
  var shelfFinal = lowestSuperstorePrice(product, ssSale);
  function cheaper(m) { return shelfFinal === null || m.fi.price < shelfFinal; }
  okNow = okNow.filter(cheaper);
  okEarly = okEarly.filter(cheaper);

  var byPrice = function (a, b) { return a.fi.price - b.fi.price; };
  okNow.sort(byPrice);
  okEarly.sort(byPrice);
  var best = okNow[0] || null;
  var early = okEarly[0] || null;
  if (best && early && early.fi.price >= best.fi.price) early = null;
  return { best: best, early: early, superstoreSale: ssSale, considered: considered };
}

function lowestSuperstorePrice(product, ssSale) {
  var p = (typeof product.superstorePrice === 'number' && product.superstorePrice > 0) ? product.superstorePrice : null;
  if (ssSale && (p === null || ssSale.price < p)) p = ssSale.price;
  return p;
}

/** Savings for a row: (Superstore price - match price) x qty, qty capped at the Ad Match limit of 4. */
function savingsFor(superstorePrice, matchPrice, qty) {
  if (typeof superstorePrice !== 'number' || typeof matchPrice !== 'number') return null;
  var q = Math.min(Math.max(Number(qty) || 1, 1), 4);
  var s = (superstorePrice - matchPrice) * q;
  return s > 0 ? Math.round(s * 100) / 100 : 0;
}

/** Short "why nothing matched" summary for the Notes column. */
function whyNoMatch(considered) {
  if (!considered.length) return 'not in any local flyer this week';
  var counts = {};
  considered.forEach(function (c) {
    c.reasons.forEach(function (r) {
      var key = r.replace(/\(.*\)/, '').replace(/^.* not on competitor list$/, 'store not on competitor list').trim();
      counts[key] = (counts[key] || 0) + 1;
    });
  });
  var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 3);
  return considered.length + ' flyer item(s) checked, none matchable: ' + top.join('; ');
}

/* ---------- Deals a person typed in (Links only mode) ---------- */
// These functions are the plain-JavaScript twin of the sheet formulas in Formulas.js.
// test/formulas.test.js checks they agree with results recorded from a real Google Sheet.

/**
 * A typed date ("Dec 18", "2026-12-18", or a date cell) -> 'YYYY-MM-DD', or '' if unreadable.
 * No guessing of the year: "Jan 6" means this January, as Sheets reads it. A date from long
 * ago gets "Needs date" and a note to type the year (see evaluateTypedDeal).
 */
function parseTypedDate(v, today) {
  var out = '';
  if (isDate_(v)) {
    out = ymd(v);
  } else {
    var t = String(v || '').trim().toLowerCase().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,.]?\s+/, '');
    if (!t) return '';
    var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (iso) return iso[1] + '-' + ('0' + iso[2]).slice(-2) + '-' + ('0' + iso[3]).slice(-2);
    var months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    var m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})$/.exec(t);
    var mi = m ? months.indexOf(m[1]) : -1, day = m ? Number(m[2]) : 0;
    if (!m) {
      var dm = /^(\d{1,2})\s+([a-z]{3})[a-z]*$/.exec(t);
      if (dm) { mi = months.indexOf(dm[2]); day = Number(dm[1]); }
    }
    if (mi < 0 || day < 1 || day > 31) return '';
    out = String(today).slice(0, 4) + '-' + ('0' + (mi + 1)).slice(-2) + '-' + ('0' + day).slice(-2);
  }
  return out;
}

/**
 * Where a store stands: 'ss' (Superstore itself), 'yes', 'yes?' (on the match list but not
 * confirmed in store), 'no', 'unknown', or '' for a blank. First competitor that fits wins.
 */
function storeKey(name) { return norm(name).replace(/[ .]/g, ''); }

function storeVerdict(store, competitors) {
  var s = storeKey(store);
  if (!s) return '';
  if (s.indexOf('superstore') >= 0) return 'ss';
  for (var i = 0; i < (competitors || []).length; i++) {
    var c = competitors[i];
    var k = storeKey(c.name);
    if (k && (s.indexOf(k) >= 0 || k.indexOf(s) >= 0)) return c.match ? (c.confirmed ? 'yes' : 'yes?') : 'no';
  }
  return 'unknown';
}

/**
 * Check a deal someone found in a flyer and typed in.
 * d: { price, store, validTo ('YYYY-MM-DD' or ''), validRaw (what was typed), superstorePrice, qty, link }
 * The person vouches for "same brand and size" and "not a member or multi-buy price";
 * the sheet checks the store, the dates, the price and the 4-unit limit.
 * Returns { status, reasons, notes, savings }.
 */
function evaluateTypedDeal(d, ctx) {
  var reasons = [], notes = [];
  var ss = typeof d.superstorePrice === 'number' && d.superstorePrice > 0 ? d.superstorePrice : null;
  var sv = storeVerdict(d.store, ctx.competitors || []);
  var out = function (status) {
    return { status: status, reasons: reasons, notes: notes, sv: sv,
      savings: status === 'Matched' || status === 'Shop early' ? savingsFor(ss, d.price, d.qty) : null };
  };
  if (typeof d.price !== 'number' || !(d.price > 0) || !sv) { reasons.push(FX_WHY.lookup); return out('Look up'); }
  // A date from long ago is nearly always "Jan 6" typed in December, which Sheets reads as last January.
  var longAgo = d.validTo && d.validTo < addDays(ctx.today, -300);
  if (sv === 'ss') {
    if (longAgo) { reasons.push(FX_WHY.oldDate); return out('Needs date'); }
    if (d.validTo && d.validTo < ctx.today) { reasons.push('Superstore sale ended ' + prettyDay(d.validTo)); return out('Ad ended'); }
    reasons.push(FX_WHY.ssSale);
    return out('Superstore sale');
  }
  if (!d.validTo) {
    reasons.push(String(d.validRaw === undefined || d.validRaw === null ? '' : d.validRaw).trim() ? FX_WHY.badDate : FX_WHY.noDate);
    return out('Needs date');
  }
  if (longAgo) { reasons.push(FX_WHY.oldDate); return out('Needs date'); }
  if (d.validTo < ctx.today) { reasons.push('Ad ended ' + prettyDay(d.validTo) + '.'); return out('Ad ended'); }
  if (d.validTo > addDays(ctx.today, 45)) { reasons.push(FX_WHY.farDate); return out('Needs date'); }

  if (sv === 'no') reasons.push('Superstore does not match ' + String(d.store).trim() + ' (Settings).');
  if (sv === 'unknown') reasons.push(String(d.store).trim() + ' is not on your competitor list (Settings). Add it there if Superstore matches it.');
  if (ss !== null && d.price >= ss) reasons.push('Not cheaper than Superstore ($' + ss.toFixed(2) + ').');
  if (reasons.length) return out('No match');

  if (ss === null && !d.noShelfPrice) notes.push('type the Superstore price to see savings');
  if (!/^\s*https?:\/\//i.test(String(d.link || ''))) notes.push('paste the ad link so you can show the cashier');
  if (typeof d.qty === 'number' && d.qty > 4) notes.push('Ad Match limit is 4 per item');
  if (sv === 'yes?') notes.push(String(d.store).trim() + ' not yet confirmed on your store\'s match list');
  if (d.validTo < ctx.shopDay) {
    notes.unshift('ends ' + prettyDay(d.validTo) + ', before your ' + prettyDay(ctx.shopDay) + ' trip');
    return out('Shop early');
  }
  return out('Matched');
}

/** Staples tab: the alert text (or the reason the deal doesn't count). Twin of fxStapleAlert. */
function stapleAlert(d, ev, target, low) {
  if (ev.status !== 'Matched' && ev.status !== 'Shop early' && ev.status !== 'Superstore sale') return ev.reasons.join(' ');
  var why = [];
  var t = typeof target === 'number' && target > 0 ? target : null;
  if (t !== null && d.price <= t) why.push('at or under your $' + t.toFixed(2) + ' target');
  if (String(low || '').toLowerCase() === 'yes') why.push('among the lowest prices seen');
  if (!why.length) return t !== null ? 'Not a stock-up price: above your $' + t.toFixed(2) + ' target.' : 'Type a target price in column B to get alerts.';
  return 'GOOD PRICE: $' + d.price.toFixed(2) + ' at ' + (ev.sv === 'ss' ? 'Superstore (own sale)' : String(d.store).trim()) +
    (d.validTo ? ' until ' + prettyDay(d.validTo) : '') + ' (' + why.join(', ') + ')';
}

/**
 * One List row, start to finish: the twin of the List tab's Status, Savings, Flag and Why columns.
 * r: { item, qty, bought, ss, best, store, valid (Date or text), link }.
 */
function listRowResult(r, ctx) {
  var blank = { status: '', savings: '', flag: '', why: '' };
  if (!String(r.item === undefined || r.item === null ? '' : r.item).trim()) return blank;
  if (r.bought === true) return { status: 'Bought', savings: '', flag: '', why: '' };
  var ev = evaluateTypedDeal({ price: r.best, store: r.store, validTo: parseTypedDate(r.valid, ctx.today), validRaw: r.valid,
    superstorePrice: r.ss, qty: r.qty, link: r.link }, ctx);
  var ok = ev.status === 'Matched' || ev.status === 'Shop early';
  return { status: ev.status, savings: ok && ev.savings !== null ? ev.savings : '', flag: ok ? ev.notes.join('; ') : '',
    why: ok ? '' : ev.reasons.join(' '), ev: ev };
}

/** One Staples row: the twin of the Staples tab's Status and Alert columns. */
function stapleRowResult(r, ctx) {
  if (!String(r.item === undefined || r.item === null ? '' : r.item).trim()) return { status: '', alert: '' };
  var d = { price: r.best, store: r.store, validTo: parseTypedDate(r.valid, ctx.today), validRaw: r.valid, link: r.link, noShelfPrice: true };
  var ev = evaluateTypedDeal(d, ctx);
  return { status: ev.status, alert: stapleAlert(d, ev, r.target, r.low), ev: ev, deal: d };
}
