/**
 * The add-on's main run.
 *
 * Links only (the default): the sheet's own formulas check every deal, so this run only
 * does the things a formula can't: remember the product and Superstore price chosen for
 * each item, keep price history, copy a staple's deal from the List, and email alerts.
 * It never writes into a formula column.
 *
 * Automatic (opt-in): the script also reads the flyers itself and fills in the deals.
 * A broken source blanks its prices and says so.
 */

var PROP = { flyerSig: 'FLYER_SIGNATURE', lastFull: 'LAST_FULL_RUN', lastProblemMail: 'LAST_PROBLEM_EMAIL', lastReminder: 'LAST_FLYER_REMINDER' };

/** Full run (menu "Run now", flyer change, every morning). */
function runAll(reason) { return withLock_(function () { return run_(reason || 'manual', false); }); }

/** Quick run after an edit. In Automatic mode it only looks up rows nobody has checked yet. */
function runNew(reason) { return withLock_(function () { return run_(reason || 'new items', true); }); }

/**
 * Everything that writes to the sheet goes through here, one at a time. A second tap, a
 * second person's timer or an edit made mid-run waits its turn (up to 25 seconds) instead
 * of working from rows that are about to move.
 */
function withLock_(fn) {
  // The script lock, not the document lock: the phone page runs as a web app, where there is
  // no document lock. This script belongs to one sheet, so it covers the same ground.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return 'The sheet is busy with another update. Try again in a minute.';
  try { return fn(); } finally { try { flushStatus_(); } finally { lock.releaseLock(); } }
}

function run_(reason, onlyNew) {
  ensureTabs_();
  var layout = layoutProblem_();
  if (layout) {
    setStatus_('Sheet layout', false, layout);
    setAddonMarker_('PROBLEM: ' + layout);
    return layout;
  }
  setStatus_('Sheet layout', true, 'Columns are where the add-on expects them.');
  var started = new Date();
  var settings = readSettings_();
  var repaired = syncEngine_(settings.auto);
  var net = new Net(settings.maxRequests);
  var today = ymd(started);
  var ctx = {
    today: today,
    shopDay: nextShoppingDay(today, settings.shoppingDays, settings.oneOffDay),
    competitors: settings.competitors,
    allowMultiBuy: settings.allowMultiBuy,
    allowPerWeight: settings.allowPerWeight
  };
  var st = { flippErr: null, ssErr: null, ssCfg: superstoreConfig_(settings), net: net, settings: settings, ctx: ctx, disagree: [] };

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
  st.products = loadProducts_();
  st.productsBefore = JSON.stringify(st.products);
  st.history = loadHistory_();

  var processed = 0;
  if (!settings.auto) {
    processed = tidyList_(st);
  }
  // Automatic: pass 0 does the requested work; later passes pick up items added while it ran.
  for (var pass = 0; settings.auto && pass < 3; pass++) {
    var work = collectWork_(onlyNew || pass > 0);
    var keys = Object.keys(work);
    if (!keys.length) break;
    var results = {};
    keys.forEach(function (k) { results[k] = processItem_(work[k], st); processed++; });
    writeListResults_(work, results, st);
    feedStaplesAuto_(results);
  }
  tidyStaples_(st);
  if (JSON.stringify(st.products) !== st.productsBefore) saveProducts_(st.products);
  appendHistory_(st.history);

  // Health report. A broken source is never silent.
  var srcProblems = [];
  if (!settings.auto) setStatus_('Flyer lookup', true, 'Links only: you tap Search flyers and type what you find. The sheet makes no requests to Flipp.');
  else if (st.flippErr) { setStatus_('Flipp flyers', false, st.flippErr.message); srcProblems.push(st.flippErr.message); }
  else if (processed || !onlyNew) setStatus_('Flipp search', true, 'Last search worked. ' + net.count + ' web requests this run.');
  if (st.ssCfg.on) {
    if (st.ssErr) { setStatus_('Superstore lookup', false, st.ssErr.message); srcProblems.push(st.ssErr.message); }
    else setStatus_('Superstore lookup', true, 'Working.');
  } else {
    setStatus_('Superstore lookup', true, 'Off. Tap Superstore on the List and type the price in the Superstore $ column; it is remembered per item.');
  }
  var unconfirmed = settings.competitors.filter(function (c) { return c.match && !c.confirmed; }).length;
  setStatus_('Competitor list', unconfirmed === 0, unconfirmed ?
    unconfirmed + ' stores are on the match list but not confirmed in store yet (Settings tab).' : 'Confirmed.');
  if (!settings.auto) {
    setStatus_('Sheet formulas', st.disagree.length === 0, st.disagree.length ?
      'The sheet and the add-on disagree on: ' + st.disagree.slice(0, 5).join('; ') + '. If this is still here tomorrow, the rules have drifted apart.' :
      'The sheet\'s Status column agrees with the add-on\'s own check' + (repaired.length ? '. Repaired: ' + repaired.join(', ') : '.'));
  }
  setStatus_('Last run', srcProblems.length === 0, reason + ': ' + processed + ' item(s) checked in ' +
    Math.round((new Date().getTime() - started.getTime()) / 1000) + 's.');
  if (!onlyNew) PropertiesService.getScriptProperties().setProperty(PROP.lastFull, String(Date.now()));
  if (srcProblems.length) notifyProblem_(srcProblems.join('\n'));
  setAddonMarker_(srcProblems.length ? 'PROBLEM: ' + srcProblems.join(' ') : addonOkText_());

  return processed + ' item(s) checked' + (srcProblems.length ? ', with problems: ' + srcProblems.join('; ') : '.') +
    (repaired.length ? ' Repaired ' + repaired.join(', ') + '.' : '');
}

/** What the Settings tab shows next to "Add-on script" while all is well. */
function addonOkText_() {
  return 'Installed ✓ Last ran ' + ymd(new Date()) + ' ' + Utilities.formatDate(new Date(), TZ, 'h:mm a');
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
    savings: null, flag: [], why: [], hint: '', isLow: false };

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
  if (st.ssCfg.on && !st.ssErr && p.code && daysSince_(p.ssChecked) > 6) {
    try {
      var found = superstoreSearch_(st.net, st.ssCfg, (p.brand + ' ' + p.name).trim()).filter(function (c) { return String(c.code) === String(p.code); })[0];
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
    if (storeVerdict(use.fi.store, st.settings.competitors) !== 'yes') res.flag.push(use.fi.store + ' not yet confirmed on your store\'s match list');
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
  var h = priceHistory_(w.key, price, st);
  res.hint = h.hint;
  res.isLow = h.isLow;
  return res;
}

/**
 * What we've seen this item sell for in the last 12 weeks (deals only, not the regular shelf price).
 * "Low" needs at least 4 prices on record, so one lucky week doesn't count as a pattern.
 */
function priceHistory_(key, price, st) {
  var seen = pricesSeen_(key, st.history, 84);
  var out = { lowSeen: null, typical: null, isLow: false, hint: '' };
  if (!seen.length) return out;
  out.lowSeen = Math.min.apply(null, seen);
  out.typical = Math.round(percentile(seen, 50) * 100) / 100;
  out.isLow = typeof price === 'number' && seen.length >= 4 && price <= percentile(seen, st.settings.goodPercentile);
  if (seen.length >= 2) {
    out.hint = 'Lowest seen $' + out.lowSeen.toFixed(2) + ', usually $' + out.typical.toFixed(2) + ' (' + seen.length + ' prices, 12 weeks)' +
      (out.isLow ? '. This is a low price.' : '');
  }
  return out;
}

function daysSince_(d) {
  if (!isDate_(d)) return 999;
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
  ensureRows_(sh, rows.length + 1);
  if (rows.length) sh.getRange(2, 1, rows.length, PRODUCT_HEADERS.length).setValues(rows);
}

/* ---------- History (feature 4 and 5) ---------- */

function loadHistory_() {
  var rows = rows_(TAB.history);
  var keys = {}, shelf = {};
  rows.forEach(function (r) {
    // A typed deal that did not count ("No") is kept apart, so it is recorded again once it does.
    keys[r[10] + '|' + r[1] + '|' + r[4] + (r[8] === 'No' && /^typed-/.test(String(r[10])) ? '|no' : '')] = true;
    if (r[5] === 'superstore shelf') shelf[r[1]] = r[4];
  });
  return { rows: rows, keys: keys, pending: [], shelf: shelf };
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

/** Superstore's regular price: one History row each time it changes. */
function recordShelfPrice_(key, price, st) {
  if (st.history.shelf[key] === price) return;
  st.history.shelf[key] = price;
  var row = [new Date(), key, 'Real Canadian Superstore', 'regular shelf price', price, 'superstore shelf', '', '', '', '', 'shelf'];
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

/** Deal prices seen for an item in the last `days` days: matchable ads and Superstore's own sales. */
function pricesSeen_(key, history, days) {
  var cutoff = Date.now() - days * 86400000;
  return history.rows.filter(function (r) {
    return r[1] === key && (r[8] === 'Yes' || r[5] === 'superstore flyer') &&
      isDate_(r[0]) && r[0].getTime() >= cutoff && typeof r[4] === 'number';
  }).map(function (r) { return r[4]; });
}

function appendHistory_(history) {
  if (!history.pending.length) return;
  var sh = sheet_(TAB.history);
  var start = sh.getLastRow() + 1;
  ensureRows_(sh, start + history.pending.length - 1);
  sh.getRange(start, 1, history.pending.length, HISTORY_HEADERS.length).setValues(history.pending);
  history.pending = [];
}

/* ---------- Automatic mode: writing what the script found ---------- */

function writeListResults_(work, results, st) {
  var sh = sheet_(TAB.list);
  Object.keys(work).forEach(function (k) {
    var w = work[k], r = results[k];
    var use = r.best || r.early;
    var sale = !use && r.ssSale ? r.ssSale : null;
    var ends = use ? use.fi.validTo : (sale ? sale.validTo : '');
    w.rows.forEach(function (rowNum) {
      var qty = w.qtyByRow[rowNum];
      var savings = use ? savingsFor(r.ssPrice, use.fi.price, qty || 1) : null;
      // A source that is down blanks the prices it would have found, never what a person typed.
      var down = r.status === 'Source down';
      if (down) sh.getRange(rowNum, L.status + 1).setValue(r.status);
      else sh.getRange(rowNum, L.product + 1, 1, 2).setValues([[r.product, r.status]]);
      if (r.ssPrice !== null) sh.getRange(rowNum, L.superstore + 1).setValue(r.ssPrice);
      sh.getRange(rowNum, L.best + 1, 1, 8).setValues([[
        use ? use.fi.price : (sale ? sale.price : ''),
        use ? use.fi.store : (sale ? 'Superstore (own sale)' : ''),
        ends ? dateFromYmd_(ends) : '',
        use ? use.fi.url : (sale ? sale.url : ''),
        savings === null ? '' : savings,
        r.flag.join('; '),
        r.why.join(' '),
        r.hint
      ]]);
      if (down) return;
      var pc = sh.getRange(rowNum, L.product + 1);
      if (r.candidates.length) {
        pc.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(r.candidates, true).setAllowInvalid(true).build());
      } else {
        pc.clearDataValidations();
      }
    });
  });
}

/** Automatic mode: put each staple's deal (or nothing) on the Staples tab. Its formulas do the rest. */
function feedStaplesAuto_(results) {
  var sh = sheet_(TAB.staples);
  rows_(TAB.staples).forEach(function (r, i) {
    var res = results[itemKey(r[ST.item])];
    if (!res) return;
    var use = res.best || res.early || (res.ssSale ? { fi: res.ssSale } : null);
    if (res.product) sh.getRange(i + 2, ST.product + 1).setValue(res.product);
    sh.getRange(i + 2, ST.best + 1, 1, 4).setValues([use ?
      [use.fi.price, isSuperstore(use.fi.store) ? 'Superstore (own sale)' : use.fi.store, use.fi.validTo ? dateFromYmd_(use.fi.validTo) : '', use.fi.url || ''] :
      ['', '', '', '']]);
  });
}

/* ---------- Links only mode: housekeeping around the sheet's formulas ---------- */

/**
 * Goes down the List once. Remembers the product and Superstore price typed for each item,
 * fills them in when the item comes back, keeps price history, and passes good deals on
 * staples to the Staples tab. Returns the number of open rows.
 */
function tidyList_(st) {
  var sh = sheet_(TAB.list);
  var data = rows_(TAB.list);
  var n = 0, hints = [], hintsChanged = false, deals = {};

  data.forEach(function (r, i) {
    var item = String(r[L.item]).trim();
    var hint = '';
    if (item && r[L.bought] !== true) {
      n++;
      var rowNum = i + 2, key = itemKey(item), filled = false;
      var p = st.products[key] || (st.products[key] = newProduct_(key));

      // Exact product: what's typed on the row, else what was chosen last time.
      var productText = String(r[L.product] || '').trim();
      if (productText) {
        if (productText !== p.chosen) { p.chosen = productText; p.name = productText; p.brand = ''; p.size = ''; p.code = ''; p.locked = true; }
      } else if (p.chosen) {
        productText = p.chosen;
        sh.getRange(rowNum, L.product + 1).setValue(productText);
        filled = true;
      }

      // Superstore price: typed on the row, else the remembered one if it is recent enough to trust.
      var ss = typeof r[L.superstore] === 'number' && r[L.superstore] > 0 ? r[L.superstore] : null;
      if (ss !== null) {
        if (p.ssPrice !== ss) {
          if (typeof p.ssPrice === 'number') sh.getRange(rowNum, L.superstore + 1).clearNote();
          p.ssPrice = ss; p.ssChecked = new Date();
        }
      } else if (r[L.superstore] === '' && typeof p.ssPrice === 'number' && p.ssPrice > 0 && daysSince_(p.ssChecked) <= REMEMBER_PRICE_DAYS) {
        ss = p.ssPrice;
        sh.getRange(rowNum, L.superstore + 1).setValue(ss)
          .setNote('Remembered from ' + prettyDay(ymd(p.ssChecked)) + '. Tap Superstore to check it is still right.');
        filled = true;
      }
      if (ss !== null) recordShelfPrice_(key, ss, st);

      var link = String(r[L.flyer] || '').trim();
      var res = listRowResult({ item: item, qty: r[L.qty], bought: false, ss: ss, best: r[L.best], store: r[L.store],
        valid: r[L.valid], link: link }, st.ctx);
      if (!filled && String(r[L.status]) !== res.status) {
        st.disagree.push('List row ' + rowNum + ' (sheet "' + r[L.status] + '", add-on "' + res.status + '")');
      }

      var live = res.status === 'Matched' || res.status === 'Shop early' || res.status === 'Superstore sale';
      var validTo = parseTypedDate(r[L.valid], st.ctx.today);
      if (live || res.status === 'No match') {
        recordTypedDeal_(key, { store: String(r[L.store]).trim(), price: r[L.best], validTo: validTo, name: productText || item }, res.status, res.why, st);
      }
      if (live) {
        hint = priceHistory_(key, r[L.best], st).hint;
        var d = { price: r[L.best], store: String(r[L.store]).trim(), validTo: validTo, link: link, product: productText };
        if (!deals[key] || d.price < deals[key].price) deals[key] = d;
      }
    }
    hints.push([hint]);
    if (String(r[L.hist] === undefined ? '' : r[L.hist]) !== hint) hintsChanged = true;
  });

  if (hintsChanged) sh.getRange(2, L.hist + 1, hints.length, 1).setValues(hints);
  feedStaples_(deals, st);
  return n;
}

var REMEMBER_PRICE_DAYS = 45;

/** A typed deal goes into History once per ad and price. */
function recordTypedDeal_(key, fi, status, why, st) {
  // No end date (a Superstore sale): count it once a week.
  var id = 'typed-' + storeKey(fi.store) + '-' + (fi.validTo || 'week' + Math.floor(Date.parse(st.ctx.today) / 604800000));
  var ok = status !== 'No match';
  var k = id + '|' + key + '|' + fi.price + (ok ? '' : '|no');
  if (st.history.keys[k]) return;
  st.history.keys[k] = true;
  var row = [new Date(), key, fi.store, 'typed: ' + fi.name, fi.price, isSuperstore(fi.store) ? 'superstore flyer' : 'flyer',
    '', fi.validTo, ok ? 'Yes' : 'No', ok ? '' : why, id];
  st.history.rows.push(row);
  st.history.pending.push(row);
}

/* ---------- Staples (feature 3) ---------- */

/** Items ticked "Staple" on the List get a row on the Staples tab. */
function syncStaplesFromList_() {
  var have = {};
  rows_(TAB.staples).forEach(function (r) { have[itemKey(r[ST.item])] = true; });
  var add = [];
  rows_(TAB.list).forEach(function (r) {
    var k = itemKey(r[L.item]);
    if (k && r[L.staple] === true && !have[k]) { have[k] = true; add.push(String(r[L.item]).trim()); }
  });
  if (!add.length) return;
  var free = emptyRows_('staples', add.length);
  add.forEach(function (name, i) { sheet_(TAB.staples).getRange(free[i], ST.item + 1).setValue(name); });
}

/**
 * A good deal typed on the List is copied to that item's Staples row, so nobody types it twice.
 * Only when the Staples row has no deal, an ended one, or a dearer one. A cheaper deal
 * already there stays, with or without an end date.
 */
function feedStaples_(deals, st) {
  var sh = sheet_(TAB.staples);
  rows_(TAB.staples).forEach(function (r, i) {
    var d = deals[itemKey(r[ST.item])];
    if (!d) return;
    var has = typeof r[ST.best] === 'number' && r[ST.best] > 0;
    var ends = parseTypedDate(r[ST.valid], st.ctx.today);
    var ended = !!ends && ends < st.ctx.today;
    if (has && !ended && r[ST.best] <= d.price) return;
    if (!String(r[ST.product] || '').trim() && d.product) sh.getRange(i + 2, ST.product + 1).setValue(d.product);
    sh.getRange(i + 2, ST.best + 1, 1, 4).setValues([[d.price, d.store, d.validTo ? dateFromYmd_(d.validTo) : '', d.link]]);
  });
}

/**
 * Staples tab, both modes: the price-history numbers a formula can't know (Lowest seen,
 * Typical, Low?), and one email per new good price. The sheet's own Alert column shows
 * the same wording; this only adds the history and the email.
 */
function tidyStaples_(st) {
  var sh = sheet_(TAB.staples);
  var data = rows_(TAB.staples);
  var out = [], alerts = [], alertRows = [];
  data.forEach(function (r, i) {
    var item = String(r[ST.item]).trim();
    var row = ['', '', '', r[ST.alerted] === undefined ? '' : r[ST.alerted]];
    if (item) {
      var key = itemKey(item);
      var d = { item: item, target: r[ST.target], best: r[ST.best], store: r[ST.store], valid: r[ST.valid],
        link: String(r[ST.link] || '').trim(), low: '' };
      var first = stapleRowResult(d, st.ctx);
      var live = first.status === 'Matched' || first.status === 'Shop early' || first.status === 'Superstore sale';
      if (!st.settings.auto && (live || first.status === 'No match')) {
        recordTypedDeal_(key, { store: String(d.store).trim(), price: d.best, validTo: first.deal.validTo,
          name: String(r[ST.product] || '').trim() || item }, first.status, first.alert, st);
      }
      var h = priceHistory_(key, live ? d.best : null, st);
      row[0] = h.lowSeen === null ? '' : h.lowSeen;
      row[1] = h.typical === null ? '' : h.typical;
      row[2] = h.isLow ? 'yes' : '';
      d.low = row[2];
      var res = stapleRowResult(d, st.ctx);
      if (/^GOOD/.test(res.alert)) {
        var id = storeKey(d.store) + '-' + res.deal.validTo + '@' + d.best;
        if (id !== String(r[ST.alerted] || '')) {
          alerts.push(item + ': ' + res.alert + (/^https?:\/\//i.test(d.link) ? '\n   ' + d.link : ''));
          alertRows.push({ i: i, id: id });
        }
      }
    }
    out.push(row);
  });
  // Send first. A deal counts as "alerted" only once the email has really gone, so a failed send is tried again.
  if (alerts.length) {
    try {
      MailApp.sendEmail(alertTo_(st.settings), 'Grocery staples on sale (' + alerts.length + ')',
        'Good prices this week you can get at Superstore with Ad Match:\n\n' + alerts.join('\n\n') +
        '\n\nOpen the sheet: ' + ss_().getUrl());
      alertRows.forEach(function (a) { out[a.i][3] = a.id; });
      setStatus_('Staples email', true, 'Sent ' + prettyDay(st.ctx.today) + ': ' + alerts.length + ' good price' + (alerts.length === 1 ? '' : 's') + '.');
    } catch (e) {
      setStatus_('Staples email', false, 'Could not send the alert email (it will be tried again): ' + e.message);
    }
  }
  var changed = data.some(function (r, i) {
    for (var c = 0; c < 4; c++) if (String(r[ST.lowSeen + c] === undefined ? '' : r[ST.lowSeen + c]) !== String(out[i][c])) return true;
    return false;
  });
  if (changed) sh.getRange(2, ST.lowSeen + 1, out.length, 4).setValues(out);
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

/* ---------- Weekly "new flyers are out" reminder (Links only) ---------- */

/**
 * What still needs a look in the flyers: open List items and staples with no live deal.
 * Returns [{ name, why, url }], one per item.
 */
function flyerTodo_(settings, ctx) {
  var seen = {}, out = [];
  var consider = function (item, product, res, validRaw) {
    var key = itemKey(item);
    if (!key || seen[key]) return;
    if (res.status !== 'Look up' && res.status !== 'Ad ended' && res.status !== 'Needs date') return;
    seen[key] = true;
    var ends = parseTypedDate(validRaw, ctx.today);
    var name = String(item).trim();
    var exact = String(product || '').trim();
    out.push({
      name: name + (exact && norm(exact) !== key ? ' (' + exact + ')' : ''),
      why: res.status === 'Ad ended' && ends ? 'last ad ended ' + prettyDay(ends) :
        res.status === 'Needs date' ? 'needs the ad\'s last day' : 'not looked up yet',
      url: flippWebSearchUrl((exact || name).split(' · ').join(' '), settings.postal)
    });
  };
  rows_(TAB.list).forEach(function (r) {
    if (r[L.bought] === true) return;
    consider(r[L.item], r[L.product], listRowResult({ item: r[L.item], qty: r[L.qty], bought: false, ss: r[L.superstore],
      best: r[L.best], store: r[L.store], valid: r[L.valid], link: r[L.flyer] }, ctx), r[L.valid]);
  });
  rows_(TAB.staples).forEach(function (r) {
    consider(r[ST.item], r[ST.product], stapleRowResult({ item: r[ST.item], target: r[ST.target], best: r[ST.best],
      store: r[ST.store], valid: r[ST.valid], link: r[ST.link] }, ctx), r[ST.valid]);
  });
  return out;
}

function escapeHtml_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * On the "Weekly reminder day" morning: one email listing what to look up, each with its
 * flyer search link. Nothing to look up, or the setting blank: no email. Returns how many items.
 */
function sendFlyerReminder_(settings, today) {
  if (settings.auto || settings.reminderDays.indexOf(dowOf(today)) < 0) return 0;
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP.lastReminder) === today) return 0;
  if (layoutProblem_()) return 0;
  var ctx = { today: today, shopDay: nextShoppingDay(today, settings.shoppingDays, settings.oneOffDay), competitors: settings.competitors };
  var todo = flyerTodo_(settings, ctx);
  if (!todo.length) return 0;
  var n = todo.length, things = n + ' thing' + (n === 1 ? '' : 's');
  var intro = 'New flyers are usually out today. ' + things + ' to look up for your next trip (' + prettyDay(ctx.shopDay) + '):';
  var outro = 'Found the same brand and size cheaper? Type the price, store and the ad\'s last day on the List or Staples tab:';
  var text = intro + '\n\n' + todo.map(function (t) { return '- ' + t.name + ' (' + t.why + ')\n  ' + t.url; }).join('\n') +
    '\n\n' + outro + '\n' + ss_().getUrl() + '\n\nTo stop these emails, clear "Weekly reminder day" on the Settings tab.';
  var html = '<p>' + escapeHtml_(intro) + '</p><ul>' + todo.map(function (t) {
    return '<li><a href="' + escapeHtml_(t.url) + '">' + escapeHtml_(t.name) + '</a> <span style="color:#666">(' + escapeHtml_(t.why) + ')</span></li>';
  }).join('') + '</ul><p>' + escapeHtml_(outro) + ' <a href="' + escapeHtml_(ss_().getUrl()) + '">open the sheet</a>.</p>' +
    '<p style="color:#666;font-size:12px">To stop these emails, clear "Weekly reminder day" on the Settings tab.</p>';
  try {
    MailApp.sendEmail(alertTo_(settings), 'Flyer check: ' + things + ' to look up this week', text, { htmlBody: html });
    props.setProperty(PROP.lastReminder, today);
    setStatus_('Weekly reminder', true, 'Sent ' + prettyDay(today) + ': ' + things + '.');
  } catch (e) {
    setStatus_('Weekly reminder', false, 'Could not send the reminder email: ' + e.message);
  }
  return n;
}
