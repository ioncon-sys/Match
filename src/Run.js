/**
 * The main loop: read items, pick exact products, check flyers, apply the
 * Ad Match rules, write results, keep history, alert on staples, and rebuild
 * the Checkout tab. Fails loudly: a broken source blanks its prices and says so.
 */

var PROP = { flyerSig: 'FLYER_SIGNATURE', lastFull: 'LAST_FULL_RUN', lastProblemMail: 'LAST_PROBLEM_EMAIL' };

/** Full refresh (menu "Run now", flyer change, shopping-day morning). */
function runAll(reason) { return withLock_(function () { return run_(reason || 'manual', false); }); }

/** Only rows nobody has checked yet (new items, changed products). */
function runNew(reason) { return withLock_(function () { return run_(reason || 'new items', true); }); }

function withLock_(fn) {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(3000)) return 'A run is already going; this one was skipped.';
  try { return fn(); } finally { lock.releaseLock(); }
}

function run_(reason, onlyNew) {
  ensureTabs_();
  var started = new Date();
  var settings = readSettings_();
  var net = new Net(settings.maxRequests);
  var today = ymd(started);
  var ctx = {
    today: today,
    shopDay: nextShoppingDay(today, settings.shoppingDays),
    competitors: settings.competitors,
    allowMultiBuy: settings.allowMultiBuy,
    allowPerWeight: settings.allowPerWeight
  };
  var st = { flippErr: null, ssErr: null, ssCfg: superstoreConfig_(settings), net: net, settings: settings, ctx: ctx };

  if (settings.auto && !onlyNew) {
    try {
      var flyers = flippFlyers_(net, settings);
      PropertiesService.getScriptProperties().setProperty(PROP.flyerSig, flyers.signature);
      setStatus_('Flipp flyers', true, flyers.flyers.length + ' grocery flyers near ' + settings.postal + '.');
    } catch (e) {
      st.flippErr = e;
    }
  }

  syncStaplesFromList_();
  var products = loadProducts_();
  var history = loadHistory_();
  st.products = products;
  st.history = history;

  var processed = 0;
  if (!settings.auto) {
    // Links only: no web requests. Re-check every row from what people typed.
    processed = runLinks_(st);
    saveProducts_(products);
    appendHistory_(history);
  }
  // Automatic: pass 0 does the requested work; later passes pick up items added while it ran.
  for (var pass = 0; settings.auto && pass < 3; pass++) {
    var work = collectWork_(onlyNew || pass > 0);
    var keys = Object.keys(work);
    if (!keys.length) break;
    var results = {};
    keys.forEach(function (k) { results[k] = processItem_(work[k], st); processed++; });
    writeListResults_(work, results, st);
    updateStaples_(results, st);
    saveProducts_(products);
    appendHistory_(history);
  }

  // Health report. A broken source is never silent.
  var srcProblems = [];
  if (!settings.auto) setStatus_('Flyer lookup', true, 'Links only: you tap Search flyers and type what you find. The sheet makes no requests to Flipp.');
  else if (st.flippErr) { setStatus_('Flipp flyers', false, st.flippErr.message); srcProblems.push(st.flippErr.message); }
  else if (processed || !onlyNew) setStatus_('Flipp search', true, 'Last search worked. ' + net.count + ' web requests this run.');
  if (st.ssCfg.on) {
    if (st.ssErr) { setStatus_('Superstore lookup', false, st.ssErr.message); srcProblems.push(st.ssErr.message); }
    else setStatus_('Superstore lookup', true, 'Working.');
  } else {
    setStatus_('Superstore lookup', true, 'Off. Tap Search Superstore and type the price in the Superstore $ column; it is remembered per item.');
  }
  var unconfirmed = settings.competitors.filter(function (c) { return c.match && !c.confirmed; }).length;
  setStatus_('Competitor list', unconfirmed === 0, unconfirmed ?
    unconfirmed + ' stores are on the match list but not confirmed in store yet (Settings tab).' : 'Confirmed.');
  setStatus_('Last run', srcProblems.length === 0, reason + ': ' + processed + ' item(s) checked in ' +
    Math.round((new Date() - started) / 1000) + 's.');
  if (!onlyNew) PropertiesService.getScriptProperties().setProperty(PROP.lastFull, String(Date.now()));
  if (srcProblems.length) notifyProblem_(srcProblems.join('\n'));

  buildCheckout_(settings, ctx, srcProblems);
  return processed + ' item(s) checked' + (srcProblems.length ? ', with problems: ' + srcProblems.join('; ') : '.');
}

/** Items to check: open List rows (+ staples on a full run). */
function collectWork_(onlyNew) {
  var work = {};
  function add(text, qty, listRow, staple) {
    var k = itemKey(text);
    if (!k) return;
    if (!work[k]) work[k] = { key: k, text: String(text).trim(), qty: 0, rows: [], staple: false };
    if (!work[k].qtyByRow) work[k].qtyByRow = {};
    if (listRow) { work[k].rows.push(listRow); work[k].qtyByRow[listRow] = Math.max(1, Number(qty) || 1); work[k].qty += work[k].qtyByRow[listRow]; }
    if (staple) work[k].staple = true;
  }
  rows_(TAB.list).forEach(function (r, i) {
    if (!String(r[L.item]).trim() || r[L.bought] === true) return;
    if (onlyNew && r[L.status] && r[L.status] !== 'New') return;
    add(r[L.item], r[L.qty], i + 2, r[L.staple] === true);
  });
  if (!onlyNew) rows_(TAB.staples).forEach(function (r) { if (String(r[0]).trim()) add(r[0], 1, null, true); });
  return work;
}

/** One item, start to finish. Returns a result object for the List/Staples/Checkout. */
function processItem_(w, st) {
  var res = { status: '', product: '', candidates: [], ssPrice: null, best: null, early: null, ssSale: null,
    savings: null, flag: [], why: [], lowSeen: null, typical: null, isLow: false };

  if (st.flippErr) { res.status = 'Source down'; res.why.push(st.flippErr.message); return res; }

  var flyerItems;
  try {
    flyerItems = flippSearch_(st.net, st.settings, w.text);
  } catch (e) {
    if (e.name !== 'SourceError') throw e;
    st.flippErr = e;
    res.status = 'Source down'; res.why.push(e.message);
    return res;
  }
  recordFlyerItems_(w, flyerItems, st);

  var p = st.products[w.key] || (st.products[w.key] = newProduct_(w.key));
  if (!p.chosen) {
    var cands = [];
    if (st.ssCfg.on && !st.ssErr) {
      try { cands = superstoreSearch_(st.net, st.ssCfg, w.text); }
      catch (e) { if (e.name !== 'SourceError') throw e; st.ssErr = e; }
    }
    if (!cands.length) cands = candidatesFromFlyers(w.text, flyerItems);
    var hits = {};
    cands.forEach(function (c) { hits[productKey(c)] = flyerHitsFor_(c, w.key, st); });
    var ranked = rankCandidates(w.text, cands, hits).slice(0, 6);
    p.candidates = ranked.map(function (c) { return { label: candidateLabel(c), c: c }; });
    var ch = choose(ranked);
    if (ch.sure) applyCandidate_(p, ch.pick);
  }
  res.candidates = (p.candidates || []).map(function (x) { return x.label; });

  if (!p.chosen) {
    res.status = res.candidates.length ? 'Pick product' : 'Not found';
    res.why.push(res.candidates.length ? 'Several products fit. Choose the exact one in the Product column.' :
      'No product with a clear size found in Superstore or local flyers. Try a more specific name (e.g. "Robin Hood all purpose flour 2.5 kg").');
    return res;
  }
  res.product = p.chosen;
  if (p.source === 'flyer' && !st.ssCfg.on) res.why.push('Picked from local flyers: check Superstore carries this exact item.');

  // Keep the Superstore shelf price fresh when the lookup is on.
  if (st.ssCfg.on && !st.ssErr && p.code && p.ssChecked !== 'typed' && daysSince_(p.ssChecked) > 6) {
    try {
      var found = superstoreSearch_(st.net, st.ssCfg, (p.brand + ' ' + p.name).trim()).filter(function (c) { return c.code === p.code; })[0];
      if (found && typeof found.superstorePrice === 'number') { p.ssPrice = found.superstorePrice; p.ssChecked = new Date(); }
    } catch (e) { if (e.name !== 'SourceError') throw e; st.ssErr = e; }
  }

  var product = { name: p.name, brand: p.brand, sizeText: p.size, size: parseSizes(p.size)[0] || null,
    superstorePrice: typeof p.ssPrice === 'number' && p.ssPrice > 0 ? p.ssPrice : null };
  if (product.superstorePrice !== null) recordShelfPrice_(w.key, product.superstorePrice, st);
  var m = findBestMatch(product, flyerItems, st.ctx);
  markMatchable_(w.key, m, st);

  var shelf = lowestSuperstorePrice(product, m.superstoreSale);
  res.ssPrice = shelf;
  res.ssSale = m.superstoreSale;
  res.best = m.best;
  res.early = m.early;
  var use = m.best || m.early;

  if (use) {
    res.status = m.best ? 'Matched' : 'Shop early';
    res.savings = savingsFor(shelf, use.fi.price, Math.max(1, w.qty));
    res.flag = res.flag.concat(use.notes);
    if (m.best && m.early) res.flag.push('cheaper until ' + prettyDay(m.early.fi.validTo) + ': $' + m.early.fi.price.toFixed(2) + ' at ' + m.early.fi.store);
    if (!storeConfirmed_(use.fi.store, st.settings.competitors)) res.flag.push(use.fi.store + ' not yet confirmed on your store\'s match list');
    if (shelf === null) res.why.push('Superstore price unknown: type it in the Superstore $ column to see savings.');
    if (w.qty > 4) res.flag.push('Ad Match limit is 4 per item');
  } else if (m.superstoreSale) {
    res.status = 'Superstore sale';
    res.why.push('Superstore\'s own flyer is the best price; no match needed.');
  } else {
    res.status = 'No match';
    res.why.push(whyNoMatch(m.considered));
  }

  // Price history (feature 4).
  var price = use ? use.fi.price : (m.superstoreSale ? m.superstoreSale.price : null);
  var seen = pricesSeen_(w.key, st.history, 84);
  if (seen.length) {
    res.lowSeen = Math.min.apply(null, seen);
    res.typical = percentile(seen, 50);
    if (price !== null && seen.length >= 4 && price <= percentile(seen, st.settings.goodPercentile)) res.isLow = true;
    res.why.push('Lowest seen in 12 weeks: $' + res.lowSeen.toFixed(2) + (res.isLow ? '. This is a genuinely low price.' : ''));
  }
  return res;
}

function storeConfirmed_(store, competitors) {
  var s = norm(store).replace(/ /g, '');
  return competitors.some(function (c) {
    var k = norm(c.name).replace(/ /g, '');
    return c.match && c.confirmed && k && (s.indexOf(k) >= 0 || k.indexOf(s) >= 0);
  });
}

function daysSince_(d) {
  if (!(d instanceof Date)) return 999;
  return (Date.now() - d.getTime()) / 86400000;
}

/* ---------- Products ---------- */

function newProduct_(key) {
  return { key: key, chosen: '', brand: '', name: '', size: '', code: '', ssPrice: '', ssChecked: '', url: '',
    source: '', locked: false, candidates: [] };
}

function applyCandidate_(p, c) {
  p.chosen = candidateLabel(c);
  p.brand = c.brand || '';
  p.name = c.name;
  p.size = c.sizeText || (c.size ? formatSize(c.size) : '');
  p.code = c.code || '';
  if (typeof c.superstorePrice === 'number') { p.ssPrice = c.superstorePrice; p.ssChecked = new Date(); }
  p.url = c.url || '';
  p.source = c.source || '';
}

function loadProducts_() {
  var map = {};
  rows_(TAB.products).forEach(function (r) {
    if (!r[0]) return;
    var cands = [];
    try { cands = r[11] ? JSON.parse(r[11]) : []; } catch (e) { cands = []; }
    map[r[0]] = { key: r[0], chosen: r[1], brand: r[2], name: r[3], size: r[4], code: r[5], ssPrice: r[6],
      ssChecked: r[7], url: r[8], source: r[9], locked: r[10] === true, candidates: cands };
  });
  return map;
}

function saveProducts_(map) {
  var sh = sheet_(TAB.products);
  var rows = Object.keys(map).sort().map(function (k) {
    var p = map[k];
    var cands = JSON.stringify(p.candidates || []);
    if (cands.length > 45000) cands = JSON.stringify((p.candidates || []).slice(0, 3));
    return [p.key, p.chosen, p.brand, p.name, p.size, p.code, p.ssPrice, p.ssChecked, p.url, p.source, p.locked === true, cands];
  });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, PRODUCT_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, PRODUCT_HEADERS.length).setValues(rows);
}

/* ---------- History (feature 4 and 5) ---------- */

function loadHistory_() {
  var rows = rows_(TAB.history);
  var keys = {};
  rows.forEach(function (r) { keys[r[10] + '|' + r[1] + '|' + r[4]] = true; });
  return { rows: rows, keys: keys, pending: [] };
}

function recordFlyerItems_(w, flyerItems, st) {
  var head = tokens(w.text).slice(-1)[0];
  flyerItems.forEach(function (fi) {
    if (fi.online || fi.price === null) return;
    if (head && tokens(fi.name + ' ' + fi.description).indexOf(head) < 0 &&
        tokens(fi.name + ' ' + fi.description).indexOf(head + 's') < 0) return;
    var k = fi.id + '|' + w.key + '|' + fi.price;
    if (st.history.keys[k]) return;
    st.history.keys[k] = true;
    var row = [new Date(), w.key, fi.store, (fi.name + ' ' + fi.description).trim(), fi.price,
      isSuperstore(fi.store) ? 'superstore flyer' : 'flyer', fi.validFrom, fi.validTo, '', '', fi.id];
    st.history.rows.push(row);
    st.history.pending.push(row);
  });
}

/** Superstore's regular price, at most one History row per item per day. */
function recordShelfPrice_(key, price, st) {
  var k = 'shelf-' + ymd(new Date()) + '|' + key + '|' + price;
  if (st.history.keys[k]) return;
  st.history.keys[k] = true;
  var row = [new Date(), key, 'Real Canadian Superstore', 'regular shelf price', price, 'superstore shelf', '', '', '', '',
    'shelf-' + ymd(new Date())];
  st.history.rows.push(row);
  st.history.pending.push(row);
}

/** Fill Matchable / Why not on this run's new history rows for the chosen product. */
function markMatchable_(key, m, st) {
  var byId = {};
  m.considered.forEach(function (c) { byId[c.fi.id] = c; });
  st.history.pending.forEach(function (row) {
    if (row[1] !== key) return;
    var c = byId[row[10]];
    if (!c) return;
    row[8] = c.reasons.length ? 'No' : 'Yes';
    row[9] = c.reasons.join('; ');
  });
}

/** How often has this exact candidate shown up in competitor flyers? (smarter picks) */
function flyerHitsFor_(cand, key, st) {
  var n = 0, seenAds = {};
  st.history.rows.forEach(function (r) {
    if (r[1] !== key || r[5] !== 'flyer' || seenAds[r[10]]) return;
    if (identityCheck(cand, { name: String(r[3]), description: '' }).ok) { n++; seenAds[r[10]] = true; }
  });
  return n;
}

/** Matchable prices seen for an item in the last `days` days. */
function pricesSeen_(key, history, days) {
  var cutoff = Date.now() - days * 86400000;
  return history.rows.filter(function (r) {
    return r[1] === key && (r[8] === 'Yes' || r[5] === 'superstore flyer' || r[5] === 'superstore shelf') &&
      r[0] instanceof Date && r[0].getTime() >= cutoff && typeof r[4] === 'number';
  }).map(function (r) { return r[4]; });
}

function appendHistory_(history) {
  if (!history.pending.length) return;
  var sh = sheet_(TAB.history);
  sh.getRange(sh.getLastRow() + 1, 1, history.pending.length, HISTORY_HEADERS.length).setValues(history.pending);
  history.pending = [];
}

/* ---------- Writing results ---------- */

function writeListResults_(work, results, st) {
  var sh = sheet_(TAB.list);
  var stamp = new Date();
  Object.keys(work).forEach(function (k) {
    var w = work[k], r = results[k];
    var use = r.best || r.early;
    var sale = !use && r.ssSale ? r.ssSale : null;
    w.rows.forEach(function (rowNum) {
      var qty = w.qtyByRow[rowNum];
      var savings = use ? savingsFor(r.ssPrice, use.fi.price, qty || 1) : null;
      sh.getRange(rowNum, L.product + 1, 1, 2).setValues([[r.product, r.status]]);
      writeSearchLinks_(sh, rowNum, r.product || w.text, st.settings);
      var vals = [[
        r.ssPrice === null ? '' : r.ssPrice,
        use ? use.fi.price : (sale ? sale.price : ''),
        use ? use.fi.store : (sale ? 'Superstore (own sale)' : ''),
        use ? use.fi.validTo : (sale ? sale.validTo : ''),
        '',
        savings === null ? '' : savings,
        r.flag.join('; '),
        r.why.join(' '),
        stamp
      ]];
      sh.getRange(rowNum, L.superstore + 1, 1, vals[0].length).setValues(vals);
      var link = use ? use.fi.url : (sale ? sale.url : '');
      var cell = sh.getRange(rowNum, L.flyer + 1);
      if (link) cell.setFormula(linkFormula(link, 'Open ad')); else cell.clearContent();
      var pc = sh.getRange(rowNum, L.product + 1);
      if (r.candidates.length) {
        pc.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(r.candidates, true).setAllowInvalid(true).build());
      } else {
        pc.clearDataValidations();
      }
      sh.getRange(rowNum, L.status + 1).setBackground(statusColour_(r.status));
      sh.getRange(rowNum, L.best + 1).setFontWeight(r.isLow ? 'bold' : 'normal');
    });
  });
}

var STATUS_COLOURS = { 'Matched': '#d9ead3', 'Shop early': '#fff2cc', 'Superstore sale': '#d0e0f3', 'Pick product': '#fce5cd',
  'Look up': '#fce5cd', 'Needs date': '#fce5cd', 'Source down': '#f4cccc', 'No match': '#f3f3f3', 'Not found': '#f3f3f3',
  'Ad ended': '#f3f3f3' };

function statusColour_(status) { return STATUS_COLOURS[status] || '#ffffff'; }

/** The two tap-to-search links on a List row. */
function writeSearchLinks_(sh, rowNum, query, settings) {
  var q = String(query || '').split(' · ').slice(0, 2).join(' ').trim();
  if (!q) return;
  sh.getRange(rowNum, L.searchFlyers + 1).setFormula(linkFormula(flippWebSearchUrl(q, settings.postal), 'Search flyers'));
  sh.getRange(rowNum, L.searchSs + 1).setFormula(linkFormula(superstoreWebSearchUrl(q), 'Superstore'));
}

/* ---------- Links only mode ---------- */

/**
 * No automated reading of Flipp. Each row gets search links; people type the deal they
 * found (price, store, last day, ad link) and the sheet checks it against the rules.
 * Returns the number of rows checked.
 */
function runLinks_(st) {
  var sh = sheet_(TAB.list);
  var data = rows_(TAB.list);
  var formulas = data.length ? sh.getRange(2, L.flyer + 1, data.length, 1).getFormulas() : [];
  var results = {}, n = 0, stamp = new Date();

  data.forEach(function (r, i) {
    var item = String(r[L.item]).trim();
    if (!item || r[L.bought] === true) return;
    n++;
    var rowNum = i + 2, key = itemKey(item);
    var p = st.products[key] || (st.products[key] = newProduct_(key));

    // Exact product: what's typed on the row, else what we remembered for this item.
    var productText = String(r[L.product] || '').trim();
    if (productText && productText !== p.chosen) { p.chosen = productText; p.name = productText; p.brand = ''; p.locked = true; }
    if (!productText) productText = p.chosen || '';

    // Superstore price: typed on the row, else remembered.
    var typedSs = typeof r[L.superstore] === 'number' && r[L.superstore] > 0 ? r[L.superstore] : null;
    if (typedSs !== null) { p.ssPrice = typedSs; p.ssChecked = 'typed'; }
    var ss = typedSs !== null ? typedSs : (typeof p.ssPrice === 'number' && p.ssPrice > 0 ? p.ssPrice : null);
    if (ss !== null) recordShelfPrice_(key, ss, st);

    var link = urlFromHyperlink_(formulas[i] ? formulas[i][0] : '');
    if (!link && /^https?:\/\//i.test(String(r[L.flyer]).trim())) link = String(r[L.flyer]).trim();
    var store = String(r[L.store] || '').trim();
    var price = typeof r[L.best] === 'number' && r[L.best] > 0 ? r[L.best] : null;

    var res = { status: '', product: productText, ssPrice: ss, best: null, early: null, ssSale: null,
      flag: [], why: [], lowSeen: null, typical: null, isLow: false };
    var savings = null;

    if (price === null || !store) {
      res.status = 'Look up';
      res.why.push('Tap Search flyers. If the same brand and size is cheaper at a store Superstore matches, type the price, store and the ad\'s last day here.');
    } else {
      var validTo = parseTypedDate(r[L.valid], st.ctx.today);
      var ev = evaluateTypedDeal({ price: price, store: store, validTo: validTo, superstorePrice: ss, qty: r[L.qty], link: link }, st.ctx);
      res.status = ev.status;
      res.flag = ev.notes.slice();
      res.why = ev.reasons.slice();
      savings = ev.savings;
      var fi = { id: 'typed-' + norm(store).replace(/ /g, '') + '-' + validTo, store: store, price: price, validFrom: '',
        validTo: validTo, url: link, name: productText || item, description: '' };
      if (ev.status === 'Matched') res.best = { fi: fi, notes: ev.notes };
      if (ev.status === 'Shop early') res.early = { fi: fi, notes: ev.notes };
      if (ev.status === 'Superstore sale') res.ssSale = fi;
      if ((res.best || res.early) && !storeConfirmed_(store, st.settings.competitors)) {
        res.flag.push(store + ' not yet confirmed on your store\'s match list');
      }
      if (validTo) recordTypedDeal_(key, fi, ev, st);
      var seen = pricesSeen_(key, st.history, 84);
      if (seen.length) {
        res.lowSeen = Math.min.apply(null, seen);
        res.typical = percentile(seen, 50);
        if (seen.length >= 4 && price <= percentile(seen, st.settings.goodPercentile)) res.isLow = true;
        res.why.push('Lowest seen in 12 weeks: $' + res.lowSeen.toFixed(2) + (res.isLow ? '. This is a genuinely low price.' : ''));
      }
    }

    sh.getRange(rowNum, L.status + 1).setValue(res.status).setBackground(statusColour_(res.status));
    writeSearchLinks_(sh, rowNum, productText || item, st.settings);
    if (typedSs === null && ss !== null) sh.getRange(rowNum, L.superstore + 1).setValue(ss);
    sh.getRange(rowNum, L.savings + 1, 1, 4).setValues([[savings === null ? '' : savings, res.flag.join('; '), res.why.join(' '), stamp]]);
    sh.getRange(rowNum, L.best + 1).setFontWeight(res.isLow ? 'bold' : 'normal');

    // Best result per item feeds the Staples tab.
    var cur = results[key];
    var rank = function (x) { return x.best ? 0 : x.early ? 1 : x.ssSale ? 2 : 3; };
    if (!cur || rank(res) < rank(cur)) results[key] = res;
  });

  updateStaples_(results, st);
  writeStapleLinks_(st.settings);
  return n;
}

/** A typed deal goes into History once per ad and price. */
function recordTypedDeal_(key, fi, ev, st) {
  var k = fi.id + '|' + key + '|' + fi.price;
  if (st.history.keys[k]) return;
  st.history.keys[k] = true;
  var ok = ev.status === 'Matched' || ev.status === 'Shop early';
  var row = [new Date(), key, fi.store, 'typed: ' + fi.name, fi.price, isSuperstore(fi.store) ? 'superstore flyer' : 'flyer',
    '', fi.validTo, ok ? 'Yes' : 'No', ok ? '' : ev.reasons.join(' '), fi.id];
  st.history.rows.push(row);
  st.history.pending.push(row);
}

/** Search link for every staple, so a weekly check is one tap each. */
function writeStapleLinks_(settings) {
  var sh = sheet_(TAB.staples);
  rows_(TAB.staples).forEach(function (r, i) {
    var q = String(r[0] || '').trim();
    if (q) sh.getRange(i + 2, 12).setFormula(linkFormula(flippWebSearchUrl(q, settings.postal), 'Search flyers'));
  });
}

/* ---------- Staples (feature 3) ---------- */

function syncStaplesFromList_() {
  var sh = sheet_(TAB.staples);
  var have = {};
  rows_(TAB.staples).forEach(function (r) { have[itemKey(r[0])] = true; });
  var add = [];
  rows_(TAB.list).forEach(function (r) {
    var k = itemKey(r[L.item]);
    if (k && r[L.staple] === true && !have[k]) { have[k] = true; add.push([String(r[L.item]).trim()]); }
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, 1).setValues(add);
}

function updateStaples_(results, st) {
  var sh = sheet_(TAB.staples);
  var data = rows_(TAB.staples);
  var alerts = [];
  data.forEach(function (r, i) {
    var k = itemKey(r[0]);
    var res = results[k];
    if (!res) return;
    var use = res.best || res.early || (res.ssSale ? { fi: res.ssSale, notes: [] } : null);
    var target = Number(r[1]) || null;
    var alert = '';
    if (use) {
      var reasons = [];
      if (target && use.fi.price <= target) reasons.push('at or under your $' + target.toFixed(2) + ' target');
      if (res.isLow) reasons.push('among the lowest prices seen');
      if (reasons.length) alert = 'GOOD PRICE: $' + use.fi.price.toFixed(2) + ' at ' + use.fi.store + ' until ' + prettyDay(use.fi.validTo) + ' (' + reasons.join(', ') + ')';
    } else if (res.status === 'Source down') {
      alert = 'Could not check: ' + res.why.join(' ');
    }
    var lastAlerted = String(r[10] || '');
    var alertId = use ? use.fi.id + '@' + use.fi.price : '';
    var row = i + 2;
    sh.getRange(row, 3, 1, 8).setValues([[
      res.product || res.status,
      use ? use.fi.price : '',
      use ? (isSuperstore(use.fi.store) ? 'Superstore (own sale)' : use.fi.store) : '',
      use ? use.fi.validTo : '',
      '',
      res.lowSeen === null ? '' : res.lowSeen,
      res.typical === null ? '' : Math.round(res.typical * 100) / 100,
      alert
    ]]);
    var lc = sh.getRange(row, 7);
    if (use && use.fi.url) lc.setFormula(linkFormula(use.fi.url, 'Open ad')); else lc.clearContent();
    sh.getRange(row, 10).setBackground(/^GOOD/.test(alert) ? '#d9ead3' : '#ffffff');
    if (/^GOOD/.test(alert) && alertId !== lastAlerted) {
      alerts.push(r[0] + ': ' + alert + (use.fi.url ? '\n   ' + use.fi.url : ''));
      sh.getRange(row, 11).setValue(alertId);
    }
  });
  if (alerts.length) {
    try {
      MailApp.sendEmail(alertTo_(st.settings), 'Grocery staples on sale (' + alerts.length + ')',
        'Good prices this week you can get at Superstore with Ad Match:\n\n' + alerts.join('\n\n') +
        '\n\nOpen the sheet: ' + ss_().getUrl());
    } catch (e) {
      setStatus_('Staples email', false, 'Could not send the alert email: ' + e.message);
    }
  }
}

function alertTo_(settings) {
  return settings.alertEmails.trim() || Session.getEffectiveUser().getEmail();
}

/** Email about a broken data source, at most once a day. */
function notifyProblem_(msg) {
  var props = PropertiesService.getScriptProperties();
  var today = ymd(new Date());
  if (props.getProperty(PROP.lastProblemMail) === today) return;
  props.setProperty(PROP.lastProblemMail, today);
  try {
    MailApp.sendEmail(alertTo_(readSettings_()), 'Price match sheet: a data source is not working',
      'The price-match sheet could not get trustworthy prices:\n\n' + msg +
      '\n\nAffected items say "Source down" and show no prices, so nothing wrong is shown.\n' +
      'Open the Status tab for details: ' + ss_().getUrl());
  } catch (e) { /* email quota or permission: Status tab still shows it */ }
}

/* ---------- Checkout tab (feature 1 and 2) ---------- */

function buildCheckout_(settings, ctx, problems) {
  var sh = sheet_(TAB.checkout);
  sh.clear();
  sh.clearConditionalFormatRules();
  var listSh = sheet_(TAB.list);
  var all = rows_(TAB.list);
  var links = all.length ? listSh.getRange(2, L.flyer + 1, all.length, 1).getFormulas() : [];
  all.forEach(function (r, i) {
    r._link = urlFromHyperlink_(links[i] ? links[i][0] : '');
    if (!r._link && /^https?:\/\//i.test(String(r[L.flyer]).trim())) r._link = String(r[L.flyer]).trim();
  });
  var list = all.filter(function (r) { return String(r[L.item]).trim() && r[L.bought] !== true; });
  var out = [];
  var formats = [];
  function push(row, style) { out.push(row.concat(['', '', '', '', '', '']).slice(0, 6)); formats.push(style || ''); }

  push(['Price matches for your next trip: ' + prettyDay(ctx.shopDay)], 'title');
  if (problems.length) push(['⚠ Don\'t trust this list: ' + problems.join(' ')], 'bad');
  else push(['Checked ' + Utilities.formatDate(new Date(), TZ, 'EEE MMM d, h:mm a') + ' ✓'], 'ok');
  push(['Refresh now', '', '', 'Record trip (after shopping)', ''], 'buttons');
  push(['Ad Match is the store\'s call at the till: same brand and size, current ad, up to 4 of each.'], 'small');
  push([''], '');

  var sections = [
    { title: 'Show the cashier (max 4 of each)', status: 'Matched' },
    { title: 'Shop early: these ads end before ' + prettyDay(ctx.shopDay), status: 'Shop early' },
    { title: 'On sale at Superstore already (no match needed)', status: 'Superstore sale' }
  ];
  var total = 0;
  sections.forEach(function (s) {
    var rows = list.filter(function (r) { return r[L.status] === s.status; })
      .sort(function (a, b) { return String(a[L.store]).localeCompare(String(b[L.store])); });
    if (!rows.length) return;
    push([s.title], 'section');
    push(['Item', 'Price $', 'Store', 'Ad ends', 'Show cashier', 'You save $'], 'head');
    rows.forEach(function (r) {
      var link = r._link;
      var ends = parseTypedDate(r[L.valid], ctx.today || ymd(new Date()));
      push([r[L.product] || r[L.item], r[L.best], r[L.store], ends ? prettyDay(ends) : '',
        link ? linkFormula(link, 'Open ad') : 'no link saved', r[L.savings]], 'row');
      if (typeof r[L.savings] === 'number') total += r[L.savings];
    });
    push([''], '');
  });

  var pick = list.filter(function (r) { return r[L.status] === 'Pick product'; }).map(function (r) { return r[L.item]; });
  if (pick.length) push(['Needs you: choose the exact product in the List tab for ' + pick.join(', ')], 'warn');
  var look = list.filter(function (r) { return r[L.status] === 'Look up' || r[L.status] === 'Needs date'; }).length;
  if (look) push([look + ' item(s) not looked up yet: open the List tab and tap Search flyers.'], 'warn');
  var down = list.filter(function (r) { return r[L.status] === 'Source down'; }).length;
  if (down) push([down + ' item(s) could not be checked (source down).'], 'bad');
  push(['Possible savings this trip: $' + total.toFixed(2)], 'section');
  push([''], '');
  push([linkFormula('https://satiafy.ca/price-match/vancouver/superstore', 'More ideas: Satiafy\'s list of items matchable at Superstore this week')], 'small');

  sh.getRange(1, 1, out.length, 6).setValues(out);
  formats.forEach(function (f, i) {
    var r = sh.getRange(i + 1, 1, 1, 6);
    if (f === 'title') r.setFontSize(15).setFontWeight('bold');
    if (f === 'ok') r.setFontColor('#38761d');
    if (f === 'bad') r.setFontColor('#cc0000').setFontWeight('bold');
    if (f === 'warn') r.setFontColor('#b45f06').setFontWeight('bold');
    if (f === 'section') r.setFontWeight('bold').setFontSize(12).setBackground('#eef3e8');
    if (f === 'head') r.setFontWeight('bold').setFontColor('#666666');
    if (f === 'small') r.setFontColor('#666666').setFontSize(9);
    if (f === 'row') { r.setFontSize(12); sh.getRange(i + 1, 2).setNumberFormat('$0.00'); sh.getRange(i + 1, 6).setNumberFormat('$0.00'); }
    if (f === 'buttons') {
      sh.getRange(i + 1, 2).insertCheckboxes().setValue(false);
      sh.getRange(i + 1, 5).insertCheckboxes().setValue(false);
      r.setFontWeight('bold');
    }
  });
  sh.setColumnWidth(1, 220);
}

/** The List keeps the link as a HYPERLINK formula; pull the URL back out. */
function urlFromHyperlink_(formula) {
  var m = /HYPERLINK\("([^"]+)"/i.exec(String(formula || ''));
  return m ? m[1] : '';
}
