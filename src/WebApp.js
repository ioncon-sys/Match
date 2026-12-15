/**
 * The phone page: the same list, shown as a web page instead of a spreadsheet.
 *
 * The sheet stays the one place the data lives. The page reads the List, Staples and
 * Settings tabs and writes only into the cells a person would type in; Status, Savings and
 * the reasons still come from the sheet's own columns, so the page and the Checkout tab
 * can never disagree. Every change goes through the same lock and the same layout check
 * as the rest of the add-on.
 *
 * The page's HTML is web/page.html, added to the bundle as PAGE_HTML by scripts/bundle.js.
 */

/** Opening the web app's address serves the page. */
function doGet() {
  // @ts-ignore PAGE_HTML is added by scripts/bundle.js
  return HtmlService.createHtmlOutput(PAGE_HTML).setTitle('Price Match')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- What the page can ask for (called with google.script.run) ---------- */

function pageLoad() { return pageState_(); }

/** Add one item to the first free row. An item already waiting on the list is not added twice. */
function pageAddItem(name) {
  return pageWrite_(function () {
    var item = cellText(name).replace(/\s+/g, ' ').slice(0, 80);
    if (!item) return { error: 'Type an item first.' };
    var key = itemKey(item), open = 0;
    rows_(TAB.list).forEach(function (r, i) {
      if (!open && r[L.bought] !== true && itemKey(String(r[L.item]).trim()) === key) open = i + 2;
    });
    if (open) return { row: open, message: item + ' is already on the list.' };
    var row = emptyRows_('list', 1)[0];
    sheet_(TAB.list).getRange(row, 1, 1, 2).setValues([[item, 1]]);
    run_('page: new item', true); // fills in the product and Superstore price remembered for this item
    return { row: row };
  });
}

/**
 * Save what was typed on the item screen: quantity, staple tick, exact product, Superstore
 * price, and the deal (ad price, store, the ad's last day, link to the ad).
 * `item` is the name the page was showing, so a row that moved meanwhile is still found.
 */
function pageSaveItem(row, item, d) {
  return pageWrite_(function () {
    var at = pageFindRow_(row, item);
    if (!at) return { error: 'That item is no longer on the list. The list below is up to date.' };
    var clean = pageCleanItem_(d || {});
    if (clean.error) return { error: clean.error, row: at };
    pageWriteRow_(at, clean, readSettings_().auto);
    run_('page: item saved', true);
    return { row: at };
  });
}

/** Tick or untick Bought. No full run: nothing else depends on it until the trip is recorded. */
function pageSetBought(row, item, bought) {
  return pageWrite_(function () {
    var at = pageFindRow_(row, item);
    if (!at) return { error: 'That item is no longer on the list. The list below is up to date.' };
    sheet_(TAB.list).getRange(at, L.bought + 1).setValue(bought === true);
    return { row: at };
  });
}

/** Take an item off the list. The page keeps a copy for a few seconds so it can be put back. */
function pageRemoveItem(row, item) {
  return pageWrite_(function () {
    var at = pageFindRow_(row, item);
    if (!at) return { error: 'That item is no longer on the list. The list below is up to date.' };
    sheet_(TAB.list).deleteRow(at);
    addRows_('list', 1);
    return {};
  });
}

/** Undo of a removal: the item and everything typed for it go back on a free row. */
function pageRestoreItem(d) {
  return pageWrite_(function () {
    var item = cellText((d || {}).item).replace(/\s+/g, ' ').slice(0, 80);
    if (!item) return { error: 'Nothing to put back.' };
    var clean = pageCleanItem_(d);
    if (clean.error) return { error: clean.error };
    var row = emptyRows_('list', 1)[0], sh = sheet_(TAB.list);
    sh.getRange(row, 1, 1, 2).setValues([[item, clean.qty]]);
    sh.getRange(row, L.bought + 1).setValue(d.bought === true);
    pageWriteRow_(row, clean, readSettings_().auto);
    run_('page: item put back', true);
    return { row: row };
  });
}

/** "We're going on a different day this time." A blank date goes back to the usual shopping days. */
function pageSetTrip(day) {
  return pageWrite_(function () {
    var text = String(day || '').trim(), today = ymd(new Date());
    if (text && !/^\d{4}-\d{2}-\d{2}$/.test(text)) return { error: 'Pick a date from the calendar.' };
    if (text && text < today) return { error: 'That day has passed. Pick today or a later day.' };
    var sh = sheet_(TAB.settings);
    var keys = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]).trim() !== 'One-off shopping date') continue;
      sh.getRange(i + 1, 2).setValue(text ? dateFromYmd_(text) : '');
      run_('page: shopping day', true);
      return {};
    }
    return { error: 'The Settings tab has no "One-off shopping date" line.' };
  });
}

/** After shopping: save the trip's savings and clear the bought items (same as the Checkout tab's tick-box). */
function pageRecordTrip() {
  return pageWrite_(function () { return { message: recordTripLocked_() }; });
}

/* ---------- Helpers ---------- */

/** The sheet's reasons that talk about cells and columns, said the page's way. */
function pageWhy_(why) {
  if (why === FX_WHY.lookup) return 'Flyers not checked yet. Search them, and save any deal you find for the same brand and size.';
  if (why === FX_WHY.noDate) return 'Pick the last day of the ad.';
  if (why === FX_WHY.badDate) return 'The ad\'s last day could not be read. Pick it again.';
  if (why === FX_WHY.oldDate) return 'That date is long past. Pick the ad\'s last day again.';
  return why;
}

/** One change at a time, never into a sheet whose columns have moved; then the fresh list goes back to the page. */
function pageWrite_(fn) {
  var out;
  try {
    out = withLock_(function () {
      ensureTabs_();
      var layout = layoutProblem_();
      return layout ? { error: layout } : fn();
    });
  } catch (e) {
    out = { error: 'That did not save: ' + e.message };
  }
  if (typeof out === 'string') out = { error: out }; // the sheet was busy
  var state = pageState_();
  state.error = (out && out.error) || '';
  state.message = (out && out.message) || '';
  state.row = (out && out.row) || 0;
  return state;
}

/** The row holding this item: where the page last saw it, else wherever it has moved to. 0 if it is gone. */
function pageFindRow_(row, item) {
  var want = String(item || '').trim(), n = Number(row) || 0;
  if (!want) return 0;
  var rows = rows_(TAB.list);
  var is = function (r) { return r && String(r[L.item]).trim() === want; };
  if (is(rows[n - 2])) return n;
  var open = 0, any = 0;
  rows.forEach(function (r, i) {
    if (!is(r)) return;
    if (!any) any = i + 2;
    if (!open && r[L.bought] !== true) open = i + 2;
  });
  return open || any;
}

/** What the page sent -> values fit for the sheet, or { error } saying what to fix. */
function pageCleanItem_(d) {
  var price = function (v, what) {
    var t = String(v === undefined || v === null ? '' : v).replace(/[$\s]/g, '').replace(',', '.');
    if (!t) return '';
    var n = Number(t);
    if (!/^\d+(\.\d+)?$/.test(t) || !(n > 0) || n >= 10000) throw new Error('Type the ' + what + ' as a number, like 4.49.');
    return round2(n);
  };
  try {
    var out = { ss: price(d.ss, 'Superstore price'), best: price(d.best, 'ad price') };
    var qty = Math.round(Number(d.qty));
    out.qty = qty >= 1 && qty <= 99 ? qty : 1;
    out.staple = d.staple === true;
    out.product = cellText(d.product).replace(/\s+/g, ' ').slice(0, 120);
    out.store = cellText(d.store).replace(/\s+/g, ' ').slice(0, 60);
    var valid = String(d.valid || '').trim();
    if (valid && !/^\d{4}-\d{2}-\d{2}$/.test(valid)) throw new Error('Pick the ad\'s last day from the calendar.');
    out.valid = valid ? dateFromYmd_(valid) : '';
    out.link = String(d.link || '').trim().slice(0, 500);
    if (out.link && !/^https?:\/\/\S+$/i.test(out.link)) throw new Error('The ad link should start with https:// and have no spaces.');
    return out;
  } catch (e) {
    return { error: e.message };
  }
}

/**
 * Write the typed cells of one List row, changed cells only, and keep the remembered
 * product and Superstore price in step (the sheet's own edit trigger does not fire for
 * changes a script makes). In Automatic mode the deal cells belong to the add-on, so only
 * the quantity, staple tick, product and Superstore price are written.
 */
function pageWriteRow_(row, v, auto) {
  var sh = sheet_(TAB.list);
  var now = sh.getRange(row, 1, 1, L.flyer + 1).getValues()[0];
  var same = function (a, b) {
    if (isDate_(a) || isDate_(b)) return isDate_(a) && isDate_(b) && ymd(a) === ymd(b);
    return String(a) === String(b);
  };
  var set = function (col, value) {
    if (same(now[col], value)) return false;
    sh.getRange(row, col + 1).setValue(value);
    return true;
  };
  set(L.qty, v.qty);
  set(L.staple, v.staple);
  var product = set(L.product, v.product), ss = set(L.superstore, v.ss);
  if (!auto) { set(L.best, v.best); set(L.store, v.store); set(L.valid, v.valid); set(L.flyer, v.link); }
  if (product) listEdited_(sh.getRange(row, L.product + 1));
  if (ss) listEdited_(sh.getRange(row, L.superstore + 1));
}

/**
 * Everything the page shows, as plain text and numbers (dates as 'YYYY-MM-DD').
 * Reads only. Status, savings and reasons are the sheet's own answers; where a formula has
 * not answered (blank or an error) in Links only mode, the script's twin of the formula fills in.
 */
function pageState_() {
  var today = ymd(new Date());
  var state = { ok: true, today: today, problem: '', warning: '', notice: '', error: '', message: '', row: 0,
    items: [], stock: [], stores: [], summary: { matched: 0, savings: 0, todo: 0, ended: 0, bought: 0 }, year: null };
  var ss = ss_();
  if (!ss.getSheetByName(TAB.list) || !ss.getSheetByName(TAB.settings)) {
    state.problem = 'This sheet has no List or Settings tab yet. Open the sheet on a computer and run Price Match > Set up add-on and timers.';
    return state;
  }
  state.problem = layoutProblem_();
  if (state.problem) return state;
  SpreadsheetApp.flush();

  var settings = readSettings_();
  var ctx = { today: today, shopDay: nextShoppingDay(today, settings.shoppingDays, settings.oneOffDay), competitors: settings.competitors };
  state.shopDay = ctx.shopDay;
  state.shopDayText = prettyDay(ctx.shopDay);
  state.oneOff = settings.oneOffDay && settings.oneOffDay >= today ? settings.oneOffDay : '';
  state.auto = settings.auto;
  state.stores = settings.competitors.filter(function (c) { return String(c.name).trim(); }).map(function (c) {
    return { name: String(c.name).trim(), kind: storeVerdict(c.name, settings.competitors) };
  });

  var text = function (v) { return isDate_(v) ? prettyDay(ymd(v)) : String(v === null || v === undefined ? '' : v).trim(); };
  var num = function (v) { return typeof v === 'number' && isFinite(v) ? round2(v) : ''; };
  var link = function (v) { var t = text(v); return /^https?:\/\/\S+$/i.test(t) ? t : ''; };
  var unanswered = function (v) { var t = text(v); return !t || t.charAt(0) === '#'; };
  var S = state.summary;

  rows_(TAB.list).forEach(function (r, i) {
    var item = text(r[L.item]);
    if (!item) return;
    var bought = r[L.bought] === true, product = text(r[L.product]);
    var valid = parseTypedDate(r[L.valid], today);
    var status = text(r[L.status]), savings = num(r[L.savings]), flag = text(r[L.flag]), why = text(r[L.why]);
    if (!settings.auto && unanswered(r[L.status])) {
      var res = listRowResult({ item: item, qty: r[L.qty], bought: bought, ss: r[L.superstore], best: r[L.best], store: r[L.store],
        valid: r[L.valid], link: r[L.flyer] }, ctx);
      status = res.status; savings = num(res.savings); flag = res.flag; why = res.why;
    }
    var query = product ? product.split(' · ').join(' ') : item;
    state.items.push({
      row: i + 2, item: item, qty: typeof r[L.qty] === 'number' && r[L.qty] > 0 ? r[L.qty] : 1, staple: r[L.staple] === true,
      bought: bought, product: product, status: status, ss: num(r[L.superstore]), best: num(r[L.best]), store: text(r[L.store]),
      valid: valid, validText: valid ? prettyDay(valid) : text(r[L.valid]), link: link(r[L.flyer]), savings: savings,
      flag: flag, why: pageWhy_(why), hist: text(r[L.hist]),
      flyersUrl: flippWebSearchUrl(query, settings.postal), superstoreUrl: superstoreWebSearchUrl(query)
    });
    if (bought) { S.bought++; return; }
    if (status === 'Matched' || status === 'Shop early') { S.matched++; if (typeof savings === 'number') S.savings = round2(S.savings + savings); }
    if (status === 'Look up' || status === 'Needs date' || status === 'Pick product') S.todo++;
    if (status === 'Ad ended') S.ended++;
  });

  // Staples at a good price ("Stock up" on the Checkout tab).
  if (ss.getSheetByName(TAB.staples)) {
    rows_(TAB.staples).forEach(function (r) {
      var item = text(r[ST.item]);
      if (!item) return;
      var alert = text(r[ST.alert]);
      if (unanswered(r[ST.alert])) {
        alert = stapleRowResult({ item: item, target: r[ST.target], best: r[ST.best], store: r[ST.store], valid: r[ST.valid],
          link: r[ST.link], low: r[ST.low] }, ctx).alert;
      }
      if (!/^GOOD/.test(alert)) return;
      var valid = parseTypedDate(r[ST.valid], today);
      state.stock.push({ name: text(r[ST.product]) || item, price: num(r[ST.best]), store: text(r[ST.store]),
        validText: valid ? prettyDay(valid) : '', link: link(r[ST.link]), alert: alert.replace(/^GOOD PRICE:\s*/, '') });
    });
  }

  // The Checkout tab's health line: a warning there is a warning here.
  var checkout = ss.getSheetByName(TAB.checkout);
  var health = checkout ? String(checkout.getRange('A3').getDisplayValue()) : '';
  if (/^\s*⚠/.test(health)) state.warning = health.replace(/^\s*⚠\s*/, '');
  else if (/not confirmed/.test(health)) state.notice = health;

  // Savings recorded so far this year.
  var trips = ss.getSheetByName(TAB.trips);
  if (trips) {
    var yearNow = Number(today.slice(0, 4)), saved = 0, count = 0;
    rows_(TAB.trips).forEach(function (r) {
      if (Number(r[4]) !== yearNow || typeof r[3] !== 'number') return;
      saved += r[3]; count++;
    });
    state.year = { saved: round2(saved), trips: count };
  }
  return state;
}
