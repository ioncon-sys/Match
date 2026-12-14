/**
 * Sheet layout: tab names, headers, defaults, and read/write helpers.
 * Everything a person edits is on List, Staples, Settings and Recipe.
 */

var TAB = {
  list: 'List', checkout: 'Checkout', staples: 'Staples', products: 'Products', history: 'History',
  trips: 'Trips', settings: 'Settings', recipe: 'Recipe', status: 'Status'
};

var LIST_HEADERS = ['Item', 'Qty', 'Staple', 'Bought', 'Product (exact brand + size)', 'Status', 'Search flyers',
  'Search Superstore', 'Superstore $', 'Best price $', 'Store', 'Valid until', 'Ad link (show cashier)', 'Savings $',
  'Flag', 'Why / notes', 'Checked'];
var L = { item: 0, qty: 1, staple: 2, bought: 3, product: 4, status: 5, searchFlyers: 6, searchSs: 7, superstore: 8,
  best: 9, store: 10, valid: 11, flyer: 12, savings: 13, flag: 14, why: 15, checked: 16 };

var STAPLE_HEADERS = ['Item', 'Good price $ (your target)', 'Product', 'Best now $', 'Store', 'Valid until',
  'Flyer link', 'Lowest seen $', 'Typical $', 'Alert', 'Last alerted', 'Search flyers'];
var PRODUCT_HEADERS = ['Item key', 'Chosen', 'Brand', 'Name', 'Size', 'Superstore code', 'Superstore $',
  'Superstore $ checked', 'Superstore link', 'Source', 'Locked', 'Candidates'];
var HISTORY_HEADERS = ['Seen', 'Item key', 'Store', 'Ad text', 'Price', 'Kind', 'Valid from', 'Valid to',
  'Matchable', 'Why not', 'Ad id'];
var TRIP_HEADERS = ['Date', 'Items bought', 'Items price-matched', 'Savings $', 'Year'];
var STATUS_HEADERS = ['Check', 'Result', 'When', 'Details'];

var SETTINGS_ROWS = [
  ['Postal code', 'V5M 2E9', 'Flyers are looked up for this postal code (your Superstore\'s area).'],
  ['Superstore store', '3185 Grandview Hwy, Vancouver', 'For your reference.'],
  ['Superstore store ID', '', 'Only needed for the optional Superstore price lookup.'],
  ['Shopping days', 'Mon, Tue, Fri', 'Matches that end before your next shopping day get a warning.'],
  ['Flyer lookup', 'Links only', 'Links only: you tap Search flyers and type what you find. Automatic: the sheet reads Flipp itself, which Flipp\'s terms of use do not allow.'],
  ['Alert emails', '', 'Comma-separated. Blank = the sheet owner.'],
  ['Count multi-buy prices (2 for $5)', 'No', 'Superstore usually won\'t match these. Yes only if your store confirms.'],
  ['Count per-lb / per-kg prices', 'No', 'Yes only if your store confirms it matches weighed items.'],
  ['Good price = in lowest % of what we\'ve seen', 20, 'Staples alert when a price is this low or under your target.'],
  ['Always have (skipped from recipes)', 'salt, pepper, water, cooking oil, sugar', 'Comma-separated.'],
  ['Flipp item link pattern', 'https://flipp.com/en-ca/item/{id}', 'Link shown to the cashier. {id} = the flyer item.'],
  ['Max web requests per run', 150, 'Keeps the load on Flipp and Superstore light.']
];

// Superstore decides its own competitor list per store. These are guesses until
// you tick "Confirmed in store" from the list posted at customer service.
var COMPETITOR_DEFAULTS = [
  ['Walmart', 'Yes'], ['Save-On-Foods', 'Yes'], ['Safeway', 'Yes'], ['T&T Supermarket', 'Yes'],
  ['Buy-Low Foods', 'Yes'], ['IGA', 'Yes'], ['Nesters Market', 'Yes'], ['Fresh St. Market', 'Yes'],
  ['Choices Markets', 'Yes'], ['FreshCo', 'Yes'], ['Costco', 'No'], ['No Frills', 'No'],
  ['Real Canadian Wholesale Club', 'No'], ['Shoppers Drug Mart', 'No'], ['London Drugs', 'No'],
  ['Real Canadian Superstore', 'No']
];

function ss_() { return SpreadsheetApp.getActive(); }

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Tab "' + name + '" is missing. Run Price Match > Set up sheet.');
  return sh;
}

/** Create any missing tabs with headers and formatting. Never deletes anything. */
function ensureTabs_() {
  var ss = ss_();
  function make(name, headers, widths) {
    var sh = ss.getSheetByName(name);
    if (!sh) {
      sh = ss.insertSheet(name);
      if (headers) {
        sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#eef3e8');
        sh.setFrozenRows(1);
      }
      (widths || []).forEach(function (w, i) { if (w) sh.setColumnWidth(i + 1, w); });
    }
    return sh;
  }

  var list = make(TAB.list, LIST_HEADERS, [180, 45, 55, 60, 240, 110, 100, 120, 85, 85, 130, 95, 150, 75, 200, 280, 110]);
  if (!ss.getSheetByName(TAB.list).getRange('C2').getDataValidation()) {
    var rows = list.getMaxRows() - 1;
    list.getRange(2, L.staple + 1, rows, 2).insertCheckboxes();
    list.getRange(2, L.qty + 1, rows, 1).setNumberFormat('0');
    list.getRange(2, L.superstore + 1, rows, 1).setNumberFormat('$0.00');
    list.getRange(2, L.savings + 1, rows, 1).setNumberFormat('$0.00');
    list.getRange(2, L.best + 1, rows, 1).setNumberFormat('$0.00');
    list.getRange(2, L.valid + 1, rows, 1).setNumberFormat('ddd mmm d');
    list.getRange(2, L.status + 1, rows, 3).setBackground('#fafafa');
    list.getRange(2, L.savings + 1, rows, LIST_HEADERS.length - L.savings).setBackground('#fafafa');
  }

  make(TAB.checkout, null, [190, 90, 150, 100, 200, 90]);
  make(TAB.staples, STAPLE_HEADERS, [180, 90, 240, 85, 130, 95, 150, 90, 80, 220, 110, 110]);
  make(TAB.products, PRODUCT_HEADERS, [150, 260, 110, 200, 70, 110, 85, 110, 150, 80, 55, 300]);
  make(TAB.history, HISTORY_HEADERS, [140, 140, 130, 260, 65, 90, 90, 90, 70, 260, 80]);

  var trips = make(TAB.trips, TRIP_HEADERS, [100, 90, 120, 90, 60]);
  if (!trips.getRange('G1').getValue()) {
    trips.getRange('G1:H1').setValues([['Saved this year', '=SUMIF(E2:E,YEAR(TODAY()),D2:D)']]).setFontWeight('bold');
    trips.getRange('H1').setNumberFormat('$0.00');
  }

  var settings = ss.getSheetByName(TAB.settings);
  if (!settings) {
    settings = make(TAB.settings, ['Setting', 'Value', 'What it does'], [260, 280, 460]);
    settings.getRange(2, 1, SETTINGS_ROWS.length, 3).setValues(SETTINGS_ROWS);
    var r = SETTINGS_ROWS.length + 3;
    settings.getRange(r, 1, 1, 3).setValues([['Competitor (as named in flyers)', 'Superstore matches?', 'Confirmed in store']])
      .setFontWeight('bold').setBackground('#eef3e8');
    settings.getRange(r + 1, 1, COMPETITOR_DEFAULTS.length, 2).setValues(COMPETITOR_DEFAULTS);
    settings.getRange(r + 1, 2, COMPETITOR_DEFAULTS.length + 10, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['Yes', 'No'], true).build());
    settings.getRange(r + 1, 3, COMPETITOR_DEFAULTS.length + 10, 1).insertCheckboxes();
    settings.getRange(r + COMPETITOR_DEFAULTS.length + 2, 1).setValue(
      'Add other stores in the empty rows above. Tick "Confirmed in store" once you have checked the list posted at Superstore customer service.')
      .setFontStyle('italic');
  }

  var recipe = ss.getSheetByName(TAB.recipe);
  if (!recipe) {
    recipe = make(TAB.recipe, null, [700]);
    recipe.getRange('A1').setValue('Paste a recipe or meal plan in the big box below, then tick the box to add its ingredients to the List.')
      .setFontWeight('bold').setWrap(true);
    recipe.getRange('A2').setValue('Add ingredients to List →');
    recipe.getRange('B2').insertCheckboxes();
    recipe.getRange('A4').setValue('(paste here)').setWrap(true).setVerticalAlignment('top').setBackground('#fffdf3');
    recipe.setRowHeight(4, 320);
    recipe.getRange('A6').setValue('Last result:').setFontWeight('bold');
  }

  make(TAB.status, STATUS_HEADERS, [220, 90, 150, 600]);
}

/** Settings tab -> object. */
function readSettings_() {
  var values = sheet_(TAB.settings).getDataRange().getValues();
  var s = { competitors: [] }, inComp = false;
  values.forEach(function (row) {
    var k = String(row[0] || '').trim();
    if (!k) return;
    if (/^Competitor/.test(k)) { inComp = true; return; }
    if (inComp) {
      if (/^Add other stores/.test(k)) return;
      s.competitors.push({ name: k, match: /^y/i.test(String(row[1])), confirmed: row[2] === true });
    } else {
      s[k] = row[1];
    }
  });
  var yes = function (v) { return /^y/i.test(String(v)); };
  return {
    postal: String(s['Postal code'] || 'V5M 2E9'),
    storeId: String(s['Superstore store ID'] || ''),
    shoppingDays: parseShoppingDays(s['Shopping days']),
    shoppingDaysText: String(s['Shopping days'] || ''),
    auto: /^auto/i.test(String(s['Flyer lookup'] || '')),
    alertEmails: String(s['Alert emails'] || ''),
    allowMultiBuy: yes(s['Count multi-buy prices (2 for $5)']),
    allowPerWeight: yes(s['Count per-lb / per-kg prices']),
    goodPercentile: Number(s['Good price = in lowest % of what we\'ve seen']) || 20,
    alwaysHave: String(s['Always have (skipped from recipes)'] || ''),
    linkTemplate: String(s['Flipp item link pattern'] || 'https://flipp.com/en-ca/item/{id}'),
    maxRequests: Number(s['Max web requests per run']) || 150,
    competitors: s.competitors
  };
}

/** Rows of a tab as arrays (without header). */
function rows_(name) {
  var sh = sheet_(name);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, sh.getLastColumn()).getValues();
}

/** Write a Status row (one row per check, replaced each time). */
function setStatus_(check, ok, details) {
  var sh = sheet_(TAB.status);
  var data = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues() : [];
  var row = -1;
  for (var i = 0; i < data.length; i++) if (data[i][0] === check) { row = i + 2; break; }
  if (row < 0) row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, 4).setValues([[check, ok ? 'OK' : 'PROBLEM', new Date(), details || '']]);
  sh.getRange(row, 2).setBackground(ok ? '#d9ead3' : '#f4cccc');
}

function getStatus_(check) {
  var sh = sheet_(TAB.status);
  if (sh.getLastRow() < 2) return null;
  var data = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  for (var i = 0; i < data.length; i++) if (data[i][0] === check) return { ok: data[i][1] === 'OK', when: data[i][2], details: data[i][3] };
  return null;
}
