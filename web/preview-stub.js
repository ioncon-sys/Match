// A stand-in for the Google Sheet, used only by dist/preview.html so the page can be looked at
// and tried without Google. Sample groceries; nothing is saved anywhere. The verdicts come
// from the real rule code (src/Match.js), so they behave as the sheet does.
/* global listRowResult, storeVerdict, nextShoppingDay, prettyDay, ymd, addDays, round2, itemKey, cellText,
   flippWebSearchUrl, superstoreWebSearchUrl, parseShoppingDays, pageCleanItem_, pageWhy_, COMPETITOR_DEFAULTS */
function dateFromYmd_(s) { var p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12); }

var previewServer = (function () {
  var today = ymd(new Date());
  var days = parseShoppingDays('Mon, Tue, Fri'), oneOff = '';
  var confirmed = { 'Walmart': true, 'Save-On-Foods': true };
  var competitors = COMPETITOR_DEFAULTS.map(function (c) { return { name: c[0], match: c[1] === 'Yes', confirmed: !!confirmed[c[0]] }; });
  var shop = function () { return nextShoppingDay(today, days, oneOff); };
  var day = function (n) { return dateFromYmd_(addDays(today, n)); };
  var rows = [
    { item: 'corn flour', qty: 2, staple: true, bought: false, product: 'Maseca corn flour 1 kg', ss: 5.99, best: 4.49, store: 'Walmart', valid: day(4), link: 'https://flipp.com/' },
    { item: 'eggs', qty: 1, staple: false, bought: false, product: 'Large eggs, 12', ss: 4.98, best: 3.99, store: 'Save-On-Foods', valid: day(0), link: 'https://flipp.com/' },
    { item: 'coffee', qty: 1, staple: false, bought: false, product: 'Ground coffee 340 g', ss: 11.99, best: 8.99, store: 'Superstore (its own sale)', valid: day(5), link: '' },
    { item: 'butter', qty: 1, staple: true, bought: false, product: 'Salted butter 454 g', ss: 6.49, best: 5.49, store: 'Costco', valid: day(5), link: '' },
    { item: 'bananas', qty: 1, staple: false, bought: false, product: '', ss: '', best: '', store: '', valid: '', link: '' },
    { item: 'milk', qty: 1, staple: false, bought: true, product: 'Milk 2% 4 L', ss: 5.89, best: '', store: '', valid: '', link: '' }
  ];
  var trips = [];

  function state(extra) {
    var ctx = { today: today, shopDay: shop(), competitors: competitors };
    var s = { ok: true, today: today, problem: '', warning: '', notice: '', error: '', message: '', row: 0, items: [], stock: [],
      shopDay: ctx.shopDay, shopDayText: prettyDay(ctx.shopDay), oneOff: oneOff, auto: false,
      stores: competitors.map(function (c) { return { name: c.name, kind: storeVerdict(c.name, competitors) }; }),
      summary: { matched: 0, savings: 0, todo: 0, ended: 0, bought: 0 }, year: null };
    rows.forEach(function (r, i) {
      var row = function (b) { return listRowResult({ item: r.item, qty: r.qty, bought: b, ss: r.ss, best: r.best, store: r.store, valid: r.valid, link: r.link }, ctx); };
      var res = row(r.bought), deal = row(false);
      var valid = r.valid ? ymd(r.valid) : '', q = r.product ? r.product.split(' · ').join(' ') : r.item;
      s.items.push({ row: i + 2, item: r.item, qty: r.qty, staple: r.staple, bought: r.bought, product: r.product, status: res.status, deal: deal.status, ss: r.ss, best: r.best,
        store: r.store, valid: valid, validText: valid ? prettyDay(valid) : '', link: r.link, savings: deal.savings, flag: deal.flag, why: pageWhy_(res.why), hist: '',
        flyersUrl: flippWebSearchUrl(q, 'V5M 2E9'), superstoreUrl: superstoreWebSearchUrl(q) });
      if (deal.status === 'Matched' || deal.status === 'Shop early') { s.summary.matched++; if (typeof deal.savings === 'number') s.summary.savings = round2(s.summary.savings + deal.savings); }
      if (r.bought) { s.summary.bought++; return; }
      if (res.status === 'Look up' || res.status === 'Needs date') s.summary.todo++;
      if (res.status === 'Ad ended') s.summary.ended++;
    });
    s.stock.push({ name: 'Olive oil 1 L', price: 8.99, store: 'Save-On-Foods', validText: prettyDay(addDays(today, 5)), link: 'https://flipp.com/', alert: '' });
    if (trips.length) s.year = { saved: round2(trips.reduce(function (a, b) { return a + b; }, 0)), trips: trips.length };
    for (var k in extra || {}) s[k] = extra[k];
    return s;
  }
  function at(row, item) {
    if (rows[row - 2] && rows[row - 2].item === item) return rows[row - 2];
    return rows.filter(function (r) { return r.item === item; })[0] || null;
  }
  var gone = { error: 'That item is no longer on the list.' };
  function put(r, d) {
    var c = pageCleanItem_(d);
    if (c.error) return c.error;
    r.qty = c.qty; r.staple = c.staple; r.product = c.product; r.ss = c.ss; r.best = c.best; r.store = c.store; r.valid = c.valid; r.link = c.link;
    return '';
  }
  return {
    pageLoad: function () { return state(); },
    pageAddItem: function (name) {
      var item = cellText(name).replace(/\s+/g, ' ').slice(0, 80);
      if (!item) return state({ error: 'Type an item first.' });
      if (rows.some(function (r) { return !r.bought && itemKey(r.item) === itemKey(item); })) return state({ message: item + ' is already on the list.' });
      rows.push({ item: item, qty: 1, staple: false, bought: false, product: '', ss: '', best: '', store: '', valid: '', link: '' });
      return state();
    },
    pageSaveItem: function (row, item, d) { var r = at(row, item); if (!r) return state(gone); return state({ error: put(r, d) }); }, // one person, so every field is written
    pageSetBought: function (row, item, bought) { var r = at(row, item); if (!r) return state(gone); r.bought = bought === true; return state(); },
    pageRemoveItem: function (row, item) { var r = at(row, item); if (!r) return state(gone); rows.splice(rows.indexOf(r), 1); return state(); },
    pageRestoreItem: function (d) {
      var r = { item: d.item, bought: d.bought === true }, err = put(r, d);
      if (!err) rows.push(r);
      return state({ error: err });
    },
    pageSetTrip: function (d) {
      if (d && d < today) return state({ error: 'That day has passed. Pick today or a later day.' });
      oneOff = d || ''; return state();
    },
    pageRecordTrip: function () {
      var bought = rows.filter(function (r) { return r.bought; });
      if (!bought.length) return state({ message: 'Tick "Bought" on the List for what you bought, then record the trip.' });
      var ctx = { today: today, shopDay: today, competitors: competitors }, saved = 0;
      bought.forEach(function (r) {
        var res = listRowResult({ item: r.item, qty: r.qty, bought: false, ss: r.ss, best: r.best, store: r.store, valid: r.valid, link: r.link }, ctx);
        if ((res.status === 'Matched' || res.status === 'Shop early') && typeof res.savings === 'number') saved += res.savings;
      });
      rows = rows.filter(function (r) { return !r.bought; });
      trips.push(saved);
      return state({ message: 'Trip saved: ' + bought.length + ' item' + (bought.length === 1 ? '' : 's') + ', $' + saved.toFixed(2) + ' saved with Ad Match.' });
    }
  };
})();

// The same shape as Apps Script's google.script.run, answering after a short pause.
window.google = { script: { run: (function make(ok, fail) {
  var runner = {
    withSuccessHandler: function (f) { return make(f, fail); },
    withFailureHandler: function (f) { return make(ok, f); }
  };
  Object.keys(previewServer).forEach(function (name) {
    runner[name] = function () {
      var args = arguments;
      setTimeout(function () {
        try { var out = JSON.parse(JSON.stringify(previewServer[name].apply(null, args))); if (ok) ok(out); }
        catch (e) { if (fail) fail(e); }
      }, 350);
    };
  });
  return runner;
})(null, null) } };
