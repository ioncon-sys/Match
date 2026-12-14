/**
 * The whole sheet layout as a plain list of steps ("ops"): tabs, headings, formulas,
 * tick-boxes, dropdowns, colours. Two things read this list: the script (applyOps_ in
 * Sheet.js) and scripts/sheet-requests.js, which turns it into Google Sheets API calls.
 * One description, so a sheet built either way is the same sheet.
 */

var TAB = {
  start: 'Start here', list: 'List', checkout: 'Checkout', staples: 'Staples', products: 'Products', history: 'History',
  trips: 'Trips', settings: 'Settings', recipe: 'Recipe', status: 'Status'
};
var TAB_ORDER = ['start', 'list', 'checkout', 'staples', 'recipe', 'settings', 'trips', 'products', 'history', 'status'];

var LIST_HEADERS = ['Item', 'Qty', 'Staple', 'Bought', 'Product (exact brand + size)', 'Status', 'Search flyers',
  'Search Superstore', 'Superstore $', 'Best price $', 'Store', 'Valid until', 'Ad link (paste)', 'Savings $',
  'Flag', 'Why / notes', 'Price history', '_ends', '_store'];
var L = { item: 0, qty: 1, staple: 2, bought: 3, product: 4, status: 5, searchFlyers: 6, searchSs: 7, superstore: 8,
  best: 9, store: 10, valid: 11, flyer: 12, savings: 13, flag: 14, why: 15, hist: 16, ends: 17, sv: 18 };

var STAPLE_HEADERS = ['Item', 'Good price $ (your target)', 'Product (exact brand + size)', 'Search flyers', 'Best price $',
  'Store', 'Valid until', 'Ad link (paste)', 'Status', 'Alert', 'Lowest seen $', 'Typical $', 'Low?', 'Last alerted',
  '_ends', '_store'];
var ST = { item: 0, target: 1, product: 2, search: 3, best: 4, store: 5, valid: 6, link: 7, status: 8, alert: 9,
  lowSeen: 10, typical: 11, low: 12, alerted: 13, ends: 14, sv: 15 };

var PRODUCT_HEADERS = ['Item key', 'Chosen', 'Brand', 'Name', 'Size', 'Superstore code', 'Superstore $',
  'Superstore $ checked', 'Superstore link', 'Source', 'Locked', 'Candidates'];
var HISTORY_HEADERS = ['Seen', 'Item key', 'Store', 'Ad text', 'Price', 'Kind', 'Valid from', 'Valid to',
  'Matchable', 'Why not', 'Ad id'];
var TRIP_HEADERS = ['Date', 'Items bought', 'Items price-matched', 'Savings $', 'Year'];
var STATUS_HEADERS = ['Check', 'Result', 'When', 'Details'];

var SETTINGS_ROWS = [
  ['Postal code', 'V5M 2E9', 'Flyer searches use this postal code (your Superstore\'s area).'],
  ['Superstore store', '3185 Grandview Hwy, Vancouver', 'For your reference.'],
  ['Shopping days', 'Mon, Tue, Fri', 'Matches that end before your next shopping day get a "Shop early" warning.'],
  ['One-off shopping date', '', 'Optional. Going on a different day this time? Pick the date here. It is ignored once that day has passed.'],
  ['Next shopping day', '=NEXT', 'Worked out from Shopping days and the one-off date. Don\'t type here.'],
  ['Flyer lookup', 'Links only', 'Links only: you tap Search flyers and type what you find. Automatic: the add-on script reads Flipp itself, which Flipp\'s terms of use do not allow.'],
  ['Alert emails', '', 'For the add-on script. Comma-separated. Blank = the sheet owner.'],
  ['Weekly reminder day', 'Thu', 'For the add-on script. On this morning it emails what to look up in the new flyers. Blank = no email.'],
  ['Always have (skipped from recipes)', 'salt, pepper, water, cooking oil, sugar', 'Comma-separated.'],
  ['Add-on script', '', 'Filled in when the add-on script is set up (see the Start here tab).'],
  ['Count multi-buy prices (2 for $5)', 'No', 'Automatic lookup only. Superstore usually won\'t match these.'],
  ['Count per-lb / per-kg prices', 'No', 'Automatic lookup only. Yes only if your store confirms it matches weighed items.'],
  ['Good price = in lowest % of what we\'ve seen', 20, 'Add-on script: staples count as "Low" when the price is in this lowest share of prices seen.'],
  ['Superstore store ID', '', 'Automatic lookup only (optional Superstore price lookup).'],
  ['Flipp item link pattern', 'https://flipp.com/en-ca/item/{id}', 'Automatic lookup only.'],
  ['Max web requests per run', 150, 'Automatic lookup only. Keeps the load on Flipp and Superstore light.']
];
var COMPETITOR_HEADER_ROW = SETTINGS_ROWS.length + 3; // sheet row of the "Competitor" heading
var COMPETITOR_ROWS = 40;                             // room for stores under it

// Superstore decides its own competitor list per store. These are guesses until
// you tick "Confirmed in store" from the list posted at customer service.
var COMPETITOR_DEFAULTS = [
  ['Walmart', 'Yes'], ['Save-On-Foods', 'Yes'], ['Safeway', 'Yes'], ['T&T Supermarket', 'Yes'],
  ['Buy-Low Foods', 'Yes'], ['IGA', 'Yes'], ['Nesters Market', 'Yes'], ['Fresh St. Market', 'Yes'],
  ['Choices Markets', 'Yes'], ['FreshCo', 'Yes'], ['PriceSmart Foods', 'Yes'], ['Costco', 'No'], ['No Frills', 'No'],
  ['Real Canadian Wholesale Club', 'No'], ['Shoppers Drug Mart', 'No'], ['London Drugs', 'No'],
  ['Superstore (its own sale)', 'No']
];

var STATUS_COLOURS = { 'Matched': '#d9ead3', 'Shop early': '#fff2cc', 'Superstore sale': '#d0e0f3', 'Pick product': '#fce5cd',
  'Look up': '#fce5cd', 'Needs date': '#fce5cd', 'Source down': '#f4cccc', 'No match': '#efefef', 'Not found': '#efefef',
  'Ad ended': '#efefef', 'Bought': '#efefef' };

var START_LINES = [
  ['Grocery Price Match', 'title'],
  ['The lowest price you can get at Real Canadian Superstore (3185 Grandview Hwy) by showing a competitor\'s ad at the till.', ''],
  ['', ''],
  ['Each week', 'h'],
  ['1.  List tab: type what you need in the Item column, one per row. Anyone with the sheet can add items from their phone.', ''],
  ['2.  Tap "Superstore" on that row. Choose the exact product you would buy, then type its brand and size in Product and its shelf price in Superstore $.', ''],
  ['3.  Tap "Search flyers". If another store has the same brand and size cheaper, type the price, pick the store, pick the ad\'s last day, and paste the link to the ad.', ''],
  ['4.  The sheet checks the deal against Superstore\'s Ad Match rules and your next shopping day, then fills in Status and Savings by itself.', ''],
  ['5.  At the till: open the Checkout tab and show the cashier the ad for each item.', ''],
  ['6.  After shopping: tick Bought on the List for what you bought. Those rows drop off Checkout; delete them when you like. (With the add-on, "Record this trip" on Checkout clears them and keeps a savings total.)', ''],
  ['', ''],
  ['What Status means', 'h'],
  ['Matched:  show this ad at the till on your next shopping day.', ''],
  ['Shop early:  a good match, but the ad ends before your next shopping day.', ''],
  ['Superstore sale:  Superstore itself has it on sale. Nothing to show.', ''],
  ['No match:  the store isn\'t one Superstore matches, or the price isn\'t lower. The Why column says which.', ''],
  ['Look up:  nobody has checked the flyers for this item yet.', ''],
  ['Needs date:  type the last day of the ad.', ''],
  ['Ad ended:  the ad is over. Check the new flyers.', ''],
  ['', ''],
  ['What only you can check (the cashier will)', 'h'],
  ['Same brand, same size, same variety. Superstore only matches the identical item, and only if that Superstore carries it.', ''],
  ['The ad price must be a plain price: not a member or points price, not "2 for $5", not clearance, not online-only.', ''],
  ['Up to 4 of each item. The match is always the store\'s decision.', ''],
  ['First visit: ask customer service which stores they Ad Match, then tick "Confirmed in store" for them on the Settings tab.', ''],
  ['', ''],
  ['Shopping on a different day this time?', 'h'],
  ['Settings tab: put the date in "One-off shopping date". The sheet then checks every ad against that day instead.', ''],
  ['', ''],
  ['Staples tab', 'h'],
  ['Things you always buy. Type a target price, check them each week with Search flyers, and good prices show up on Checkout under "Stock up".', ''],
  ['', ''],
  ['Optional add-on script', 'h'],
  ['The sheet works without it. The add-on adds: recipes to list, remembering the product and price you chose for each item, email alerts for staples, a weekly "new flyers" reminder, price history, and a savings tally per trip.', ''],
  ['Setup takes about 10 minutes and is described in README.md in the Match project.', '']
];

/** Statuses that share a colour, so each colour is one formatting rule. */
function statusColourGroups() {
  var by = {}, out = [];
  Object.keys(STATUS_COLOURS).forEach(function (s) {
    var bg = STATUS_COLOURS[s];
    if (!by[bg]) { by[bg] = { bg: bg, names: [] }; out.push(by[bg]); }
    by[bg].names.push(s);
  });
  return out;
}

function a1Col(n) { var s = ''; while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; }

/**
 * Every step needed to build one tab. Rows and columns are 1-based.
 * Kinds: tab, values, format, width, rowHeight, checkbox, dropdown, dropdownRange, dateRule,
 * hideCols, protect, condText, condFormula.
 */
function layoutOps(tabKey) {
  var name = TAB[tabKey], ops = [];
  var add = function (o) { o.tab = name; ops.push(o); };
  var header = function (headers, formulas, rows) {
    var row = headers.map(function (h, i) { return (formulas && formulas[a1Col(i + 1)]) || h; });
    add({ op: 'values', row: 1, col: 1, values: [row] });
    add({ op: 'format', row: 1, col: 1, rows: 1, cols: headers.length, bold: true, bg: '#eef3e8', wrap: true, valign: 'middle' });
  };
  var widths = function (w) { w.forEach(function (px, i) { if (px) add({ op: 'width', col: i + 1, px: px }); }); };
  var HEAD = '#eef3e8', GREY = '#f6f6f6', N = 1000;

  if (tabKey === 'start') {
    add({ op: 'tab', rows: 60, cols: 2, frozen: 0, hideGrid: true });
    add({ op: 'values', row: 1, col: 1, values: START_LINES.map(function (l) { return [l[0]]; }) });
    add({ op: 'format', row: 1, col: 1, rows: START_LINES.length, cols: 1, wrap: true, size: 11, valign: 'top' });
    START_LINES.forEach(function (l, i) {
      if (l[1] === 'title') add({ op: 'format', row: i + 1, col: 1, rows: 1, cols: 1, bold: true, size: 18 });
      if (l[1] === 'h') add({ op: 'format', row: i + 1, col: 1, rows: 1, cols: 1, bold: true, size: 12, bg: HEAD });
    });
    widths([380]);
  }

  if (tabKey === 'list') {
    add({ op: 'tab', rows: N, cols: LIST_HEADERS.length, frozen: 1, frozenCols: 1 });
    header(LIST_HEADERS, listFormulas());
    widths([170, 45, 55, 60, 230, 110, 100, 90, 90, 90, 140, 100, 150, 80, 230, 330, 240, 80, 70]);
    add({ op: 'checkbox', row: 2, col: L.staple + 1, rows: N - 1, cols: 2 });
    add({ op: 'format', row: 2, col: L.qty + 1, rows: N - 1, cols: 1, numberFormat: '0' });
    [L.superstore, L.best, L.savings].forEach(function (c) { add({ op: 'format', row: 2, col: c + 1, rows: N - 1, cols: 1, numberFormat: '$0.00' }); });
    add({ op: 'format', row: 2, col: L.valid + 1, rows: N - 1, cols: 1, numberFormat: 'ddd mmm d' });
    add({ op: 'format', row: 2, col: L.ends + 1, rows: N - 1, cols: 1, numberFormat: 'ddd mmm d' });
    add({ op: 'format', row: 2, col: L.status + 1, rows: N - 1, cols: 3, bg: GREY });
    add({ op: 'format', row: 2, col: L.savings + 1, rows: N - 1, cols: 4, bg: GREY });
    add({ op: 'dateRule', row: 2, col: L.valid + 1, rows: N - 1, cols: 1 });
    add({ op: 'dropdownRange', row: 2, col: L.store + 1, rows: N - 1, cols: 1,
      source: TAB.settings + '!$A$' + (COMPETITOR_HEADER_ROW + 1) + ':$A$' + (COMPETITOR_HEADER_ROW + COMPETITOR_ROWS) });
    add({ op: 'hideCols', col: L.ends + 1, cols: 2 });
    add({ op: 'protect', row: 1, col: L.status + 1, rows: N, cols: 3, note: 'Filled in by the sheet. Typing here breaks the column.' });
    add({ op: 'protect', row: 1, col: L.savings + 1, rows: N, cols: 3, note: 'Filled in by the sheet. Typing here breaks the column.' });
    add({ op: 'protect', row: 1, col: L.ends + 1, rows: N, cols: 2, note: 'Working columns for the formulas.' });
    statusColourGroups().forEach(function (g) {
      add({ op: 'condFormula', row: 2, col: L.status + 1, rows: N - 1, cols: 1, formula: '=REGEXMATCH($F2&"","^(' + g.names.join('|') + ')$")', bg: g.bg });
    });
  }

  if (tabKey === 'checkout') {
    var r0 = CHECKOUT_FIRST_ROW, last = 300;
    add({ op: 'tab', rows: last, cols: 7, frozen: 0, hideGrid: true });
    add({ op: 'values', row: 1, col: 1, values: checkoutHeaderRows().map(function (r) { return r.concat(['', '', '']).slice(0, 3); }) });
    add({ op: 'values', row: 6, col: 1, values: [['=HYPERLINK("https://satiafy.ca/price-match/vancouver/superstore","More ideas: Satiafy\'s list of items matchable at Superstore this week")']] });
    add({ op: 'values', row: r0, col: 1, values: [[fxCheckoutLinks(), fxCheckoutList()]] });
    add({ op: 'checkbox', row: 5, col: 2, rows: 1, cols: 1 });
    add({ op: 'format', row: 1, col: 1, rows: 1, cols: 1, bold: true, size: 15 });
    add({ op: 'format', row: 2, col: 1, rows: 1, cols: 1, bold: true, size: 11 });
    add({ op: 'format', row: 3, col: 1, rows: 1, cols: 1, color: '#38761d' });
    add({ op: 'format', row: 4, col: 1, rows: 1, cols: 1, color: '#666666', size: 9 });
    add({ op: 'format', row: 5, col: 1, rows: 1, cols: 1, bold: true });
    add({ op: 'format', row: 5, col: 3, rows: 1, cols: 1, color: '#666666', size: 9 });
    add({ op: 'format', row: 6, col: 1, rows: 1, cols: 1, size: 9 });
    add({ op: 'format', row: r0, col: 1, rows: last - r0 + 1, cols: 6, size: 11 });
    add({ op: 'format', row: r0, col: 3, rows: last - r0 + 1, cols: 1, numberFormat: '$0.00', align: 'left' });
    add({ op: 'format', row: r0, col: 6, rows: last - r0 + 1, cols: 1, numberFormat: '$0.00', align: 'left' });
    add({ op: 'format', row: r0, col: 5, rows: last - r0 + 1, cols: 1, numberFormat: 'ddd mmm d', align: 'left' });
    add({ op: 'condFormula', row: 3, col: 1, rows: 1, cols: 1, formula: '=LEFT($A$3,1)="⚠"', color: '#cc0000', bold: true });
    add({ op: 'condFormula', row: 3, col: 1, rows: 1, cols: 1, formula: '=REGEXMATCH($A$3,"not confirmed")', color: '#b45f06' });
    add({ op: 'condFormula', row: r0, col: 1, rows: last - r0 + 1, cols: 6, formula: '=AND($B' + r0 + '<>"",$C' + r0 + '="",$D' + r0 + '="")', bg: HEAD, bold: true });
    add({ op: 'condFormula', row: r0, col: 1, rows: last - r0 + 1, cols: 6, formula: '=$C' + r0 + '="Price"', color: '#666666', bold: true });
    add({ op: 'hideCols', col: 7, cols: 1 });
    add({ op: 'protect', row: r0, col: 1, rows: last - r0 + 1, cols: 7, note: 'This list fills itself in from the List and Staples tabs.' });
    widths([95, 240, 75, 140, 100, 85, 60]);
  }

  if (tabKey === 'staples') {
    add({ op: 'tab', rows: 200, cols: STAPLE_HEADERS.length, frozen: 1, frozenCols: 1 });
    header(STAPLE_HEADERS, stapleFormulas());
    widths([170, 100, 230, 100, 90, 140, 100, 150, 110, 380, 90, 80, 55, 110, 80, 70]);
    [ST.target, ST.best, ST.lowSeen, ST.typical].forEach(function (c) { add({ op: 'format', row: 2, col: c + 1, rows: 199, cols: 1, numberFormat: '$0.00' }); });
    add({ op: 'format', row: 2, col: ST.valid + 1, rows: 199, cols: 1, numberFormat: 'ddd mmm d' });
    add({ op: 'format', row: 2, col: ST.ends + 1, rows: 199, cols: 1, numberFormat: 'ddd mmm d' });
    add({ op: 'format', row: 2, col: ST.search + 1, rows: 199, cols: 1, bg: GREY });
    add({ op: 'format', row: 2, col: ST.status + 1, rows: 199, cols: 6, bg: GREY });
    add({ op: 'dateRule', row: 2, col: ST.valid + 1, rows: 199, cols: 1 });
    add({ op: 'dropdownRange', row: 2, col: ST.store + 1, rows: 199, cols: 1,
      source: TAB.settings + '!$A$' + (COMPETITOR_HEADER_ROW + 1) + ':$A$' + (COMPETITOR_HEADER_ROW + COMPETITOR_ROWS) });
    add({ op: 'hideCols', col: ST.ends + 1, cols: 2 });
    add({ op: 'protect', row: 1, col: ST.search + 1, rows: 200, cols: 1, note: 'Filled in by the sheet.' });
    add({ op: 'protect', row: 1, col: ST.status + 1, rows: 200, cols: 2, note: 'Filled in by the sheet. Typing here breaks the column.' });
    add({ op: 'protect', row: 1, col: ST.ends + 1, rows: 200, cols: 2, note: 'Working columns for the formulas.' });
    statusColourGroups().forEach(function (g) {
      add({ op: 'condFormula', row: 2, col: ST.status + 1, rows: 199, cols: 1, formula: '=REGEXMATCH($I2&"","^(' + g.names.join('|') + ')$")', bg: g.bg });
    });
    add({ op: 'condFormula', row: 2, col: ST.alert + 1, rows: 199, cols: 1, formula: '=LEFT($' + a1Col(ST.alert + 1) + '2,4)="GOOD"', bg: '#d9ead3', bold: true });
  }

  if (tabKey === 'recipe') {
    add({ op: 'tab', rows: 20, cols: 3, frozen: 0 });
    add({ op: 'values', row: 1, col: 1, values: [['Paste a recipe or meal plan in the big box below, then tick the box to add its ingredients to the List. (Needs the add-on script and a Claude API key.)']] });
    add({ op: 'values', row: 2, col: 1, values: [['Add ingredients to List →', false]] });
    add({ op: 'values', row: 4, col: 1, values: [['(paste here)']] });
    add({ op: 'values', row: 6, col: 1, values: [['Last result:']] });
    add({ op: 'checkbox', row: 2, col: 2, rows: 1, cols: 1 });
    add({ op: 'format', row: 1, col: 1, rows: 1, cols: 1, bold: true, wrap: true });
    add({ op: 'format', row: 4, col: 1, rows: 1, cols: 1, wrap: true, valign: 'top', bg: '#fffdf3' });
    add({ op: 'format', row: 6, col: 1, rows: 1, cols: 1, bold: true });
    add({ op: 'format', row: 7, col: 1, rows: 1, cols: 1, wrap: true, valign: 'top' });
    add({ op: 'rowHeight', row: 4, px: 320 });
    widths([700, 60]);
  }

  if (tabKey === 'settings') {
    var r = COMPETITOR_HEADER_ROW;
    add({ op: 'tab', rows: 200, cols: 4, frozen: 1 });
    header(['Setting', 'Value', 'What it does', '']);
    add({ op: 'values', row: 2, col: 1, values: SETTINGS_ROWS.map(function (row) {
      return [row[0], row[1] === '=NEXT' ? fxNextShoppingDay() : row[1], row[2]];
    }) });
    SETTINGS_ROWS.forEach(function (row, i) {
      if (row[0] === 'Next shopping day') add({ op: 'format', row: i + 2, col: 2, rows: 1, cols: 1, numberFormat: 'ddd mmm d', bg: GREY, align: 'left' });
      if (row[0] === 'One-off shopping date') {
        add({ op: 'dateRule', row: i + 2, col: 2, rows: 1, cols: 1, help: 'Type a date, like Dec 18.' });
        add({ op: 'format', row: i + 2, col: 2, rows: 1, cols: 1, numberFormat: 'ddd mmm d', align: 'left' });
      }
      if (row[0] === 'Flyer lookup') add({ op: 'dropdown', row: i + 2, col: 2, rows: 1, cols: 1, values: ['Links only', 'Automatic'] });
      if (/^Count /.test(String(row[0]))) add({ op: 'dropdown', row: i + 2, col: 2, rows: 1, cols: 1, values: ['Yes', 'No'] });
      if (typeof row[1] === 'number') add({ op: 'format', row: i + 2, col: 2, rows: 1, cols: 1, align: 'left' });
    });
    add({ op: 'format', row: 2, col: 3, rows: SETTINGS_ROWS.length, cols: 1, color: '#666666', wrap: true });
    add({ op: 'values', row: r, col: 1, values: [['Competitor (as named in flyers)', 'Superstore matches?', 'Confirmed in store',
      'Add other stores in the empty rows below. Tick "Confirmed in store" once you have checked the list posted at Superstore customer service.']] });
    add({ op: 'format', row: r, col: 1, rows: 1, cols: 3, bold: true, bg: HEAD });
    add({ op: 'format', row: r, col: 4, rows: 1, cols: 1, italic: true, color: '#666666', wrap: true });
    add({ op: 'values', row: r + 1, col: 1, values: COMPETITOR_DEFAULTS });
    add({ op: 'dropdown', row: r + 1, col: 2, rows: COMPETITOR_ROWS, cols: 1, values: ['Yes', 'No'] });
    add({ op: 'checkbox', row: r + 1, col: 3, rows: COMPETITOR_ROWS, cols: 1 });
    widths([280, 260, 460, 380]);
  }

  if (tabKey === 'trips') {
    add({ op: 'tab', rows: 500, cols: 8, frozen: 1 });
    header(TRIP_HEADERS);
    add({ op: 'values', row: 1, col: 7, values: [['Saved this year', '=SUMIF(E2:E,YEAR(TODAY()),D2:D)']] });
    add({ op: 'format', row: 1, col: 7, rows: 1, cols: 2, bold: true });
    add({ op: 'format', row: 1, col: 8, rows: 1, cols: 1, numberFormat: '$0.00' });
    add({ op: 'format', row: 2, col: 4, rows: 499, cols: 1, numberFormat: '$0.00' });
    add({ op: 'format', row: 2, col: 1, rows: 499, cols: 1, numberFormat: 'ddd mmm d, yyyy' });
    widths([130, 100, 140, 90, 60, 30, 130, 90]);
  }

  if (tabKey === 'products') {
    add({ op: 'tab', rows: 1000, cols: PRODUCT_HEADERS.length, frozen: 1 });
    header(PRODUCT_HEADERS);
    widths([150, 260, 110, 200, 70, 110, 85, 110, 150, 80, 55, 300]);
  }
  if (tabKey === 'history') {
    add({ op: 'tab', rows: 1000, cols: HISTORY_HEADERS.length, frozen: 1 });
    header(HISTORY_HEADERS);
    widths([140, 140, 130, 260, 65, 90, 90, 90, 70, 260, 80]);
  }
  if (tabKey === 'status') {
    add({ op: 'tab', rows: 100, cols: STATUS_HEADERS.length, frozen: 1 });
    header(STATUS_HEADERS);
    add({ op: 'format', row: 2, col: 3, rows: 99, cols: 1, numberFormat: 'ddd mmm d, h:mm am/pm' });
    add({ op: 'format', row: 2, col: 4, rows: 99, cols: 1, wrap: true });
    add({ op: 'condText', row: 2, col: 2, rows: 99, cols: 1, text: 'OK', bg: '#d9ead3' });
    add({ op: 'condText', row: 2, col: 2, rows: 99, cols: 1, text: 'PROBLEM', bg: '#f4cccc', bold: true });
    widths([220, 90, 150, 600]);
  }
  return ops;
}
