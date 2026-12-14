// End-to-end run of the sheet logic against the fake Apps Script environment.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv, jsonResponse } = require('./fakegas');
const base = require('./fixtures/flipp-search-flour.json');

// Shift fixture dates so "today" in the fixture (Mon 2026-12-14) is the real today.
function shifted() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver' }).format(new Date());
  const delta = (Date.parse(today) - Date.parse('2026-12-14')) / 86400000;
  const move = s => s && s.replace(/^(\d{4}-\d{2}-\d{2})/, d => new Date(Date.parse(d) + delta * 86400000).toISOString().slice(0, 10));
  const j = JSON.parse(JSON.stringify(base));
  j.items.forEach(i => { i.valid_from = move(i.valid_from); i.valid_to = move(i.valid_to); });
  return j;
}

const flyers = { flyers: [
  { id: 501, merchant: 'Walmart', valid_from: '2026-12-11', valid_to: '2026-12-17', categories: ['Groceries'] },
  { id: 506, merchant: 'Real Canadian Superstore', valid_from: '2026-12-11', valid_to: '2026-12-17', categories: ['Groceries'] }
] };

function okHandler(url) {
  if (url.includes('/flyers?')) return jsonResponse(flyers);
  if (url.includes('/items/search')) {
    const q = decodeURIComponent(/q=([^&]*)/.exec(url)[1]);
    if (/flour/.test(q)) return jsonResponse(shifted());
    return jsonResponse({ items: [], ecom_items: [] });
  }
  throw new Error('unexpected url ' + url);
}

function setSetting(env, name, value) {
  const sh = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 20; r++) if (sh.peek(r, 1).v === name) { sh.getRange(r, 2).setValue(value); return; }
  throw new Error('no setting ' + name);
}
function getSetting(env, name) {
  const sh = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 20; r++) if (sh.peek(r, 1).v === name) return sh.getRange(r, 2).getValue();
  throw new Error('no setting ' + name);
}
function confirmStores(env, names) {
  const sh = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 60; r++) if (names.includes(sh.peek(r, 1).v)) sh.getRange(r, 3).setValue(true);
}

const EVERY_DAY = 'Mon, Tue, Wed, Thu, Fri, Sat, Sun';
const todayYmd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver' }).format(new Date());
function todayPlus(n) { return new Date(Date.parse(todayYmd()) + n * 86400000).toISOString().slice(0, 10); }
// A date cell, the way the sheet's date picker stores it.
function dateCell(env, n) { return new env.ss.DateClass(todayPlus(n) + 'T12:00:00-08:00'); }
// The weekday n days from now, as a Shopping days setting.
function dayName(n) { return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(todayPlus(n) + 'T12:00:00Z').getUTCDay()]; }

// Someone typing into the sheet. "type" fills several cells of a row by column name.
function typeRow(env, tab, map, row, vals) {
  const sh = env.ss.getSheetByName(tab);
  for (const k in vals) sh.getRange(row, map[k] + 1).setValue(vals[k]);
}
function cell(env, tab, map, row, name) { return env.ss.getSheetByName(tab).getRange(row, map[name] + 1).getValue(); }
const listCell = (env, row, name) => cell(env, 'List', env.ctx.L, row, name);
const stapleCell = (env, row, name) => cell(env, 'Staples', env.ctx.ST, row, name);

function noWeb(url) { throw new Error('links-only mode must not fetch: ' + url); }

/* ---------- Links only mode (the default): the sheet's formulas do the checking ---------- */

function linksEnv() {
  const env = makeEnv(noWeb);
  env.ctx.setup();
  setSetting(env, 'Shopping days', EVERY_DAY);
  return env;
}

test('setup builds every tab, installs the timers and marks the add-on as installed', () => {
  const env = makeEnv(noWeb);
  const g = env.ctx;
  g.setup();
  assert.deepStrictEqual(Object.keys(env.ss.sheets).sort(), Object.values(g.TAB).sort());
  assert.deepStrictEqual(env.triggers.map(t => t.getHandlerFunction()).sort(), ['dailyCheck', 'hourlyNewItems', 'onEditInstalled']);
  assert.match(getSetting(env, 'Add-on script'), /^Installed ✓ Last ran/);
  assert.deepStrictEqual([env.ss.timeZone, env.ss.locale, env.ss.recalcEvery], ['America/Vancouver', 'en_CA', 'HOUR']);
  g.setup();
  assert.strictEqual(env.triggers.length, 3, 'running setup twice does not double the timers');
  // Every header formula the sheet needs is in place.
  const list = env.ss.getSheetByName('List');
  Object.keys(g.listFormulas()).forEach(letter => assert.ok(list.getRange(letter + '1').getFormula(), 'List ' + letter + '1'));
  assert.strictEqual(env.fetches.length, 0);
});

test('links only: the add-on never writes into a formula column', () => {
  const env = linksEnv();
  const g = env.ctx;
  typeRow(env, 'List', g.L, 2, { item: 'flour', qty: 2, staple: true, superstore: 15.49, best: 12.49, store: 'Walmart', valid: dateCell(env, 3), flyer: 'https://flipp.com/en-ca/item/123' });
  typeRow(env, 'List', g.L, 3, { item: 'eggs' });
  g.runAll('test');
  g.hourlyNewItems();
  g.dailyCheck();
  const list = env.ss.getSheetByName('List'), staples = env.ss.getSheetByName('Staples');
  // In the stand-in, as in Google Sheets, a value written into a formula column turns its heading into #REF!.
  Object.keys(g.listFormulas()).forEach(letter => assert.notStrictEqual(list.getRange(letter + '1').getValue(), '#REF!', 'List ' + letter));
  Object.keys(g.stapleFormulas()).forEach(letter => assert.notStrictEqual(staples.getRange(letter + '1').getValue(), '#REF!', 'Staples ' + letter));
  assert.strictEqual(listCell(env, 2, 'status'), 'Matched');
  assert.strictEqual(listCell(env, 3, 'status'), 'Look up');
  assert.strictEqual(env.fetches.length, 0);
  assert.match(env.ss.getSheetByName('Status').dump(4), /Sheet formulas \| OK/);
});

test('links only: product and Superstore price are remembered for next time', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'List', g.L, 2, { item: 'flour', qty: 1, product: 'Robin Hood All Purpose Flour 10 kg', superstore: 15.49 });
  g.onEditInstalled({ range: list.getRange(2, g.L.superstore + 1), value: '15.49' });
  assert.strictEqual(g.loadProducts_().flour.ssPrice, 15.49);
  assert.strictEqual(g.loadProducts_().flour.chosen, 'Robin Hood All Purpose Flour 10 kg');

  // Weeks later (the old row is long gone) the item is added again: both are filled in, with a note saying where the price came from.
  list.getRange(2, 1, 1, g.L.superstore + 1).clearContent();
  typeRow(env, 'List', g.L, 5, { item: 'Flour' });
  g.onEditInstalled({ range: list.getRange(5, 1), value: 'Flour' });
  assert.strictEqual(listCell(env, 5, 'qty'), 1);
  assert.strictEqual(listCell(env, 5, 'product'), 'Robin Hood All Purpose Flour 10 kg');
  assert.strictEqual(listCell(env, 5, 'superstore'), 15.49);
  assert.match(list.getRange(5, g.L.superstore + 1).getNote(), /Remembered from/);
  assert.match(listCell(env, 5, 'searchFlyers'), /Robin%20Hood%20All%20Purpose%20Flour%2010%20kg/);

  // Emptying a remembered cell means "forget it": it is not filled in again.
  list.getRange(5, g.L.superstore + 1).setValue('');
  g.onEditInstalled({ range: list.getRange(5, g.L.superstore + 1) });
  assert.strictEqual(listCell(env, 5, 'superstore'), '');
  assert.strictEqual(list.getRange(5, g.L.superstore + 1).getNote(), '');

  // A price older than 45 days is not trusted.
  const products = g.loadProducts_();
  products.flour.ssPrice = 15.49;
  products.flour.ssChecked = new Date(Date.now() - 60 * 86400000);
  g.saveProducts_(products);
  g.runAll('test');
  assert.strictEqual(listCell(env, 5, 'superstore'), '');
  assert.strictEqual(env.fetches.length, 0);
});

test('links only: typed deals go to History once, and price history shows on the List', () => {
  const env = linksEnv();
  const g = env.ctx;
  confirmStores(env, ['Walmart']);
  typeRow(env, 'List', g.L, 2, { item: 'flour', qty: 1, product: 'Robin Hood AP Flour 10 kg', superstore: 15.49, best: 12.49, store: 'Walmart', valid: dateCell(env, 3) });
  typeRow(env, 'List', g.L, 3, { item: 'ketchup', superstore: 7.49, best: 4.97, store: 'Costco', valid: dateCell(env, 3) });
  typeRow(env, 'List', g.L, 4, { item: 'rice', superstore: 14.99, best: 12.29, store: 'Save-On-Foods', valid: dateCell(env, -1) });
  g.runAll('test');
  g.runAll('again');
  const history = env.ss.getSheetByName('History').dump(11);
  assert.strictEqual((history.match(/typed: Robin Hood AP Flour 10 kg/g) || []).length, 1, history);
  assert.match(history, /flour \| Walmart \| typed: Robin Hood AP Flour 10 kg \| 12\.49 \| flyer \|  \| \d{4}-\d\d-\d\d \| Yes/);
  assert.match(history, /ketchup \| Costco \| typed: ketchup \| 4\.97 \| flyer .* \| No \| Superstore does not match Costco/);
  assert.match(history, /flour \| Real Canadian Superstore \| regular shelf price \| 15\.49 \| superstore shelf/);
  assert.ok(!/rice \| Save-On-Foods/.test(history), 'an ad that already ended is not recorded');
  assert.strictEqual(listCell(env, 2, 'hist'), '', 'one price is not a history yet');

  // Earlier weeks: flour was seen at 13.99, 14.49, 13.49 and 16.00. 12.49 is now the lowest of five.
  const h = env.ss.getSheetByName('History');
  [13.99, 14.49, 13.49, 16.0].forEach((price, i) => h.appendRow([new Date(Date.now() - (i + 1) * 7 * 86400000), 'flour', 'Safeway',
    'typed: flour', price, 'flyer', '', todayPlus(-7 * i - 1), 'Yes', '', 'old-' + i]));
  g.runAll('third');
  assert.strictEqual(listCell(env, 2, 'hist'), 'Lowest seen $12.49, usually $13.99 (5 prices, 12 weeks). This is a low price.');
  assert.strictEqual(listCell(env, 3, 'hist'), '');
});

test('links only: staples get the deal from the List, a history-based "Low?", and one email per ad', () => {
  const env = linksEnv();
  const g = env.ctx;
  setSetting(env, 'Shopping days', dayName(4));
  setSetting(env, 'Alert emails', 'a@example.com, b@example.com');
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'List', g.L, 2, { item: 'coffee', qty: 1, staple: true, product: 'Kicking Horse 454 g', superstore: 19.99, best: 12.99,
    store: 'Safeway', valid: dateCell(env, 2), flyer: 'https://flipp.com/en-ca/item/77' });
  g.onEditInstalled({ range: list.getRange(2, g.L.staple + 1), value: 'TRUE' });

  assert.strictEqual(listCell(env, 2, 'status'), 'Shop early');
  assert.match(listCell(env, 2, 'flag'), /before your .* trip/);
  assert.strictEqual(stapleCell(env, 2, 'item'), 'coffee');
  assert.strictEqual(stapleCell(env, 2, 'product'), 'Kicking Horse 454 g');
  assert.strictEqual(stapleCell(env, 2, 'best'), 12.99);
  assert.strictEqual(stapleCell(env, 2, 'store'), 'Safeway');
  assert.strictEqual(g.ymd(stapleCell(env, 2, 'valid')), todayPlus(2));
  assert.strictEqual(stapleCell(env, 2, 'status'), 'Shop early');
  assert.match(stapleCell(env, 2, 'alert'), /Type a target price/);
  assert.strictEqual(env.mails.length, 0);

  const staples = env.ss.getSheetByName('Staples');
  staples.getRange(2, g.ST.target + 1).setValue(13);
  g.onEditInstalled({ range: staples.getRange(2, g.ST.target + 1), value: '13' });
  assert.match(stapleCell(env, 2, 'alert'), /^GOOD PRICE: \$12\.99 at Safeway until .* \(at or under your \$13\.00 target\)$/);
  assert.strictEqual(env.mails.length, 1);
  assert.strictEqual(env.mails[0].to, 'a@example.com, b@example.com');
  assert.match(env.mails[0].body, /coffee: GOOD PRICE: \$12\.99 at Safeway[\s\S]*https:\/\/flipp\.com\/en-ca\/item\/77/);
  g.runAll('again');
  g.hourlyNewItems();
  assert.strictEqual(env.mails.length, 1, 'no repeat email for the same ad');

  // A better price next: a new email.
  typeRow(env, 'Staples', g.ST, 2, { best: 11.49, store: 'Walmart', valid: dateCell(env, 5) });
  g.onEditInstalled({ range: staples.getRange(2, g.ST.best + 1), value: '11.49' });
  assert.strictEqual(env.mails.length, 2);
  assert.strictEqual(stapleCell(env, 2, 'lowSeen'), 11.49);
  assert.strictEqual(env.fetches.length, 0);
});

test('links only: something typed over a formula column is repaired on the next run', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'List', g.L, 2, { item: 'flour' });
  typeRow(env, 'List', g.L, 3, { item: 'eggs' });
  list.getRange(3, g.L.status + 1).setValue('oops');            // typed into the Status column
  assert.strictEqual(list.getRange('F1').getValue(), '#REF!');
  assert.strictEqual(listCell(env, 2, 'status'), '', 'the whole column is blank while it is blocked');
  list.getRange('N1').setValue('Savings');                       // a heading formula replaced by text
  const msg = g.runAll('test');
  assert.match(msg, /Repaired List column F, List column N/);
  assert.strictEqual(listCell(env, 2, 'status'), 'Look up');
  assert.strictEqual(listCell(env, 3, 'status'), 'Look up');
  assert.ok(list.getRange('N1').getFormula());
});

test('a heading formula that was changed (an older version, or a range that slid) is put back', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  list.getRange('F1').setFormula('={"Status";MAP(A3:A,LAMBDA(x,x))}');
  const msg = g.runAll('test');
  assert.match(msg, /Repaired List column F \(formula\)/);
  assert.strictEqual(list.getRange('F1').getFormula(), g.listFormulas().F);
  assert.doesNotMatch(g.runAll('again'), /Repaired/);
});

test('a column added to the List stops the add-on before it writes anything, and says why', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'List', g.L, 2, { item: 'flour', product: 'Robin Hood 10 kg', superstore: 15.49 });
  g.runAll('remember');
  list.getRange(2, 1, 1, g.L.superstore + 1).clearContent();

  list.insertColumnsAfter(g.L.product + 1, 1);                   // someone inserts a column after "Product"
  list.getRange(4, 1).setValue('flour');
  const before = list.dump();
  const msg = g.runAll('test');
  assert.match(msg, /columns have moved: "Status" should be in column F but is in column G/);
  assert.strictEqual(list.dump(), before, 'nothing was written to the List');
  assert.match(String(getSetting(env, 'Add-on script')), /^PROBLEM: The List tab's columns have moved/);
  assert.match(g.recordTrip_(), /columns have moved/);
  g.onEditInstalled({ range: list.getRange(4, 1), value: 'flour' });
  assert.strictEqual(list.dump(), before, 'an edit does not write either');

  list.deleteColumns(g.L.product + 2, 1);                        // undo
  assert.match(g.runAll('test'), /item\(s\) checked/);
  assert.match(String(getSetting(env, 'Add-on script')), /^Installed/);
  assert.strictEqual(listCell(env, 4, 'product'), 'Robin Hood 10 kg');
});

test('a second tap while the sheet is busy does nothing and says so', () => {
  const env = linksEnv();
  const g = env.ctx;
  typeRow(env, 'List', g.L, 2, { item: 'flour', qty: 1, superstore: 15.49, best: 12.49, store: 'Walmart', valid: dateCell(env, 3), bought: true });
  env.state.lockBusy = true;
  assert.match(g.recordTrip_(), /busy with another update/);
  assert.strictEqual(listCell(env, 2, 'item'), 'flour');
  assert.strictEqual(env.ss.getSheetByName('Trips').getLastRow(), 1);
  env.state.lockBusy = false;
  assert.match(g.recordTrip_(), /Trip saved: 1 item/);
  assert.match(g.recordTrip_(), /Tick "Bought"/, 'the second tap finds nothing left to record');
  assert.strictEqual(env.ss.getSheetByName('Trips').getLastRow(), 2);
});

test('a new item never lands on a row that still holds another item\'s numbers', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List'), staples = env.ss.getSheetByName('Staples');
  // Staples: "butter" was cleared but its deal was left behind.
  typeRow(env, 'Staples', g.ST, 2, { item: '', target: 5, best: 4.49, store: 'Walmart', valid: dateCell(env, 3) });
  typeRow(env, 'List', g.L, 2, { item: 'eggs', staple: true });
  g.onEditInstalled({ range: list.getRange(2, g.L.staple + 1), value: 'TRUE' });
  assert.strictEqual(stapleCell(env, 2, 'item'), '', 'the half-empty row is left alone');
  assert.strictEqual(stapleCell(env, 3, 'item'), 'eggs');
  assert.strictEqual(stapleCell(env, 3, 'status'), 'Look up');
  assert.deepStrictEqual(Array.from(g.emptyRows_('list', 2)), [3, 4]);
  typeRow(env, 'List', g.L, 3, { superstore: 9.99 });           // a price with no item name
  assert.deepStrictEqual(Array.from(g.emptyRows_('list', 2)), [4, 5]);
});

test('a cheaper deal already on the Staples tab is kept, with or without an end date', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'Staples', g.ST, 2, { item: 'butter', best: 3.99, store: 'Superstore' });   // Superstore's own sale, no date
  typeRow(env, 'List', g.L, 2, { item: 'butter', qty: 1, best: 4.49, store: 'Walmart', valid: dateCell(env, 3) });
  g.onEditInstalled({ range: list.getRange(2, g.L.best + 1), value: '4.49' });
  assert.strictEqual(stapleCell(env, 2, 'best'), 3.99);
  assert.strictEqual(stapleCell(env, 2, 'store'), 'Superstore');
  // A dearer deal there is replaced.
  typeRow(env, 'Staples', g.ST, 2, { best: 5.25 });
  g.runAll('test');
  assert.strictEqual(stapleCell(env, 2, 'best'), 4.49);
  assert.strictEqual(stapleCell(env, 2, 'store'), 'Walmart');
});

test('a staple alert that could not be emailed is tried again', () => {
  const env = linksEnv();
  const g = env.ctx;
  typeRow(env, 'Staples', g.ST, 2, { item: 'coffee', target: 13, best: 12.99, store: 'Walmart', valid: dateCell(env, 3) });
  env.state.mailFails = true;
  g.runAll('first');
  assert.strictEqual(env.mails.length, 0);
  assert.strictEqual(stapleCell(env, 2, 'alerted'), '', 'not marked as alerted');
  assert.strictEqual(g.getStatus_('Staples email').ok, false);
  env.state.mailFails = false;
  g.runAll('second');
  assert.strictEqual(env.mails.length, 1);
  assert.notStrictEqual(stapleCell(env, 2, 'alerted'), '');
  assert.strictEqual(g.getStatus_('Staples email').ok, true);
  g.runAll('third');
  assert.strictEqual(env.mails.length, 1);
});

test('clearing several remembered prices at once forgets them all', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  typeRow(env, 'List', g.L, 2, { item: 'flour', superstore: 15.49 });
  typeRow(env, 'List', g.L, 3, { item: 'eggs', superstore: 4.29 });
  g.runAll('remember');
  assert.strictEqual(g.loadProducts_().eggs.ssPrice, 4.29);
  const block = list.getRange(2, g.L.superstore + 1, 2, 1);
  block.clearContent();
  g.onEditInstalled({ range: block });
  assert.strictEqual(listCell(env, 2, 'superstore'), '');
  assert.strictEqual(listCell(env, 3, 'superstore'), '');
  assert.strictEqual(g.loadProducts_().flour.ssPrice, '');
  assert.strictEqual(g.loadProducts_().eggs.ssPrice, '');
});

test('a January date typed in December asks for the year instead of guessing', () => {
  const env = linksEnv();
  const g = env.ctx;
  typeRow(env, 'List', g.L, 2, { item: 'honey', qty: 1, best: 7.5, store: 'Walmart', valid: dateCell(env, -340) });
  assert.strictEqual(listCell(env, 2, 'status'), 'Needs date');
  assert.match(listCell(env, 2, 'why'), /long past.*type the year too/);
  typeRow(env, 'Staples', g.ST, 2, { item: 'honey', target: 8, best: 7.5, store: 'Walmart', valid: dateCell(env, -340) });
  g.runAll('test');
  assert.strictEqual(stapleCell(env, 2, 'status'), 'Needs date');
  assert.strictEqual(env.mails.length, 0, 'an old deal never comes back as a good price');
});

test('record trip: tallies savings, removes bought rows, keeps the List the same size', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  const rowsBefore = list.getMaxRows();
  typeRow(env, 'List', g.L, 2, { item: 'flour', qty: 6, superstore: 15.49, best: 12.49, store: 'Walmart', valid: dateCell(env, 3), bought: true });
  typeRow(env, 'List', g.L, 3, { item: 'eggs', qty: 1 });
  typeRow(env, 'List', g.L, 4, { item: 'coffee', qty: 1, superstore: 19.99, best: 12.99, store: 'Safeway', valid: dateCell(env, -2), bought: true });
  typeRow(env, 'List', g.L, 5, { item: 'ketchup', qty: 1, superstore: 7.49, best: 4.97, store: 'Costco', valid: dateCell(env, 3), bought: true });
  assert.strictEqual(listCell(env, 2, 'status'), 'Bought');

  const checkout = env.ss.getSheetByName('Checkout');
  checkout.getRange(5, 2).setValue(true);
  g.onEditInstalled({ range: checkout.getRange(5, 2), value: 'TRUE' });
  assert.strictEqual(checkout.getRange(5, 2).getValue(), false, 'the tick-box resets');

  // flour: (15.49 - 12.49) x 4 (limit) = 12.00. coffee: the ad ended 2 days ago but was live when bought = 7.00. ketchup: Costco never counts.
  const trips = env.ss.getSheetByName('Trips');
  assert.deepStrictEqual(trips.getRange(2, 2, 1, 3).getValues()[0], [3, 2, 19]);
  assert.strictEqual(listCell(env, 2, 'item'), 'eggs');
  assert.strictEqual(listCell(env, 3, 'item'), '');
  assert.strictEqual(list.getMaxRows(), rowsBefore);
  assert.strictEqual(list.getRange(rowsBefore, g.L.bought + 1).getDataValidation(), 'checkbox', 'new rows have tick-boxes');
  assert.ok(list.rules.length >= 3 && list.rules.every(r => r.ranges[0].getNumRows() === rowsBefore - 1), 'status colours cover every row');
  assert.match(g.recordTrip_(), /Tick "Bought"/);
});

test('one-off shopping date overrides the usual days until it has passed', () => {
  const env = linksEnv();
  const g = env.ctx;
  // Usual days say "today", so an ad ending tomorrow is fine...
  typeRow(env, 'List', g.L, 2, { item: 'flour', superstore: 15.49, best: 12.49, store: 'Walmart', valid: dateCell(env, 1) });
  assert.strictEqual(listCell(env, 2, 'status'), 'Matched');
  // ...but this time the trip is in 3 days: the ad will be over by then.
  setSetting(env, 'One-off shopping date', dateCell(env, 3));
  assert.strictEqual(listCell(env, 2, 'status'), 'Shop early');
  assert.strictEqual(g.readSettings_().oneOffDay, todayPlus(3));
  // A one-off date in the past is ignored.
  setSetting(env, 'One-off shopping date', dateCell(env, -1));
  assert.strictEqual(listCell(env, 2, 'status'), 'Matched');
  const s = g.readSettings_();
  assert.strictEqual(g.nextShoppingDay(todayPlus(0), s.shoppingDays, s.oneOffDay), todayPlus(0));
});

test('weekly reminder: one email on the reminder morning listing what to look up, with search links', () => {
  const env = linksEnv();
  const g = env.ctx;
  typeRow(env, 'List', g.L, 2, { item: 'flour', product: 'Robin Hood AP Flour 10 kg' });                                   // never looked up
  typeRow(env, 'List', g.L, 3, { item: 'rice', best: 12.29, store: 'Walmart', valid: dateCell(env, -1) });                 // ad ended
  typeRow(env, 'List', g.L, 4, { item: 'eggs', best: 3.99, store: 'Walmart', valid: dateCell(env, 3) });                   // live deal: not listed
  typeRow(env, 'List', g.L, 5, { item: 'milk', bought: true });                                                            // bought: not listed
  typeRow(env, 'Staples', g.ST, 2, { item: 'Coffee & tea' });                                                              // staple with no deal
  typeRow(env, 'Staples', g.ST, 3, { item: 'Flour' });                                                                     // same item as the List: once

  setSetting(env, 'Weekly reminder day', dayName(1));
  g.dailyCheck();
  assert.strictEqual(env.mails.length, 0, 'not the reminder day');

  setSetting(env, 'Weekly reminder day', dayName(0));
  g.dailyCheck();
  assert.strictEqual(env.mails.length, 1);
  const m = env.mails[0];
  assert.strictEqual(m.subject, 'Flyer check: 3 things to look up this week');
  assert.match(m.body, /- flour \(Robin Hood AP Flour 10 kg\) \(not looked up yet\)\n  https:\/\/flipp\.com\/search\/Robin%20Hood%20AP%20Flour%2010%20kg\?postal_code=V5M2E9/);
  assert.match(m.body, /- rice \(last ad ended \w{3} \w{3} \d+\)/);
  assert.match(m.body, /- Coffee & tea \(not looked up yet\)\n  https:\/\/flipp\.com\/search\/Coffee%20%26%20tea/);
  assert.ok(!/eggs|milk/.test(m.body));
  assert.match(m.html, /<a href="https:\/\/flipp\.com\/search\/Coffee%20%26%20tea\?postal_code=V5M2E9">Coffee &amp; tea<\/a>/);
  g.dailyCheck();
  assert.strictEqual(env.mails.length, 1, 'once a day at most');

  // Blank setting: no reminder at all.
  delete env.props.LAST_FLYER_REMINDER;
  setSetting(env, 'Weekly reminder day', '');
  g.dailyCheck();
  assert.strictEqual(env.mails.length, 1);
  assert.strictEqual(env.fetches.length, 0);
});

/* ---------- Recipes ---------- */

test('recipe import adds new ingredients to the first empty rows, skips pantry and duplicates', () => {
  const env = makeEnv((url, params) => {
    if (url.includes('anthropic')) {
      const body = JSON.parse(params.payload);
      assert.strictEqual(body.model, 'claude-opus-5-5');
      assert.strictEqual(body.output_config.format.type, 'json_schema');
      return jsonResponse({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' },
        { type: 'text', text: JSON.stringify({ items: [
          { item: 'Chicken drumsticks', qty: 1, note: '1 kg', pantry: false },
          { item: 'salt', qty: 1, note: '', pantry: true },
          { item: 'cabbage', qty: 1, note: '', pantry: false },
          { item: 'Green onions', qty: 2, note: '', pantry: false },
          { item: 'cooking oil', qty: 1, note: '', pantry: false }] }) }] });
    }
    throw new Error('unexpected url ' + url);
  });
  const g = env.ctx;
  g.setup();
  env.props.ANTHROPIC_API_KEY = 'sk-ant-test';
  typeRow(env, 'List', g.L, 2, { item: 'cabbage' });
  typeRow(env, 'List', g.L, 4, { item: 'milk' });
  env.ss.getSheetByName('Recipe').getRange(4, 1).setValue('Sunday: chicken drumsticks, cabbage, green onions, egg drop soup');
  const msg = g.addRecipe_();
  assert.match(msg, /2 ingredient/);
  assert.strictEqual(listCell(env, 3, 'item'), 'chicken drumsticks');
  assert.strictEqual(listCell(env, 4, 'item'), 'milk', 'an existing row is not written over');
  assert.strictEqual(listCell(env, 5, 'item'), 'green onions');
  assert.strictEqual(listCell(env, 5, 'qty'), 2);
  assert.strictEqual(listCell(env, 5, 'status'), 'Look up');
  assert.match(env.ss.getSheetByName('Recipe').getRange(7, 1).getValue(), /Skipped: salt \(always have\), cabbage \(already on list\), cooking oil \(always have\)/);
});

test('recipe without a key explains what to do', () => {
  const env = makeEnv(noWeb);
  const g = env.ctx;
  g.setup();
  env.ss.getSheetByName('Recipe').getRange(4, 1).setValue('pancakes');
  assert.match(g.addRecipe_(), /No Claude API key/);
  assert.strictEqual(env.ss.getSheetByName('Recipe').getRange(4, 1).getValue(), 'pancakes', 'the pasted recipe is not lost');
});

/* ---------- Automatic mode (opt-in, off by default): the script reads the flyers ---------- */

function autoEnv(handler) {
  const env = makeEnv(handler);
  env.ctx.ensureTabs_();
  setSetting(env, 'Flyer lookup', 'Automatic');
  return env;
}

test('automatic mode, full loop: pick product, match, history, trip', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  setSetting(env, 'Shopping days', EVERY_DAY);
  confirmStores(env, ['Walmart', 'Buy-Low Foods']);
  typeRow(env, 'List', g.L, 2, { item: 'all purpose flour', qty: 2 });
  typeRow(env, 'List', g.L, 3, { item: 'unicorn milk', qty: 1 });
  const list = env.ss.getSheetByName('List');

  const msg = g.runAll('test');
  assert.match(msg, /2 item\(s\) checked/);
  // In this mode the script fills in Status, Savings, Flag and Why, so those headings are plain text...
  ['F', 'N', 'O', 'P'].forEach(c => assert.strictEqual(list.getRange(c + '1').getFormula(), '', c + '1'));
  // ...and the search links and working columns are still the sheet's own formulas.
  ['G', 'H', 'R', 'S'].forEach(c => assert.ok(list.getRange(c + '1').getFormula(), c + '1'));

  // Robin Hood AP flour shows up in the most flyers, so it's picked without asking (smarter picks).
  assert.strictEqual(listCell(env, 2, 'status'), 'Matched', list.dump(17));
  assert.match(listCell(env, 2, 'product'), /^Robin Hood All Purpose Flour · 10 kg/);
  assert.strictEqual(listCell(env, 3, 'status'), 'Not found');
  const choices = list.getRange(2, g.L.product + 1).getDataValidation().list;
  assert.ok(choices.length >= 2, 'dropdown has alternatives');
  assert.ok(!choices.some(c => /great value/i.test(c)), 'Walmart house brand never offered: ' + choices.join(' / '));
  assert.strictEqual(listCell(env, 2, 'best'), 12.49);
  assert.strictEqual(listCell(env, 2, 'store'), 'Buy-Low Foods');
  assert.strictEqual(listCell(env, 2, 'flyer'), 'https://flipp.com/en-ca/item/1005');
  assert.ok(listCell(env, 2, 'valid') instanceof env.ss.DateClass, 'Valid until is a real date, as the cell requires');
  // Superstore's own flyer price (13.50) is the shelf price to beat: (13.50 - 12.49) x 2.
  assert.strictEqual(listCell(env, 2, 'superstore'), 13.5);
  assert.strictEqual(listCell(env, 2, 'savings'), 2.02);
  assert.strictEqual(listCell(env, 2, 'sv'), 'yes');

  const history = env.ss.getSheetByName('History');
  assert.ok(history.getLastRow() > 3, 'prices kept in History');
  assert.match(history.dump(10), /Buy-Low Foods \| Robin Hood Flour 10 kg \| 12\.49 \| flyer .*\| Yes/);
  assert.match(history.dump(10), /Save-On-Foods .*\| No \| .*member/);

  // Requests stay light: 1 flyer list + 2 searches.
  assert.ok(env.fetches.length <= 5, 'requests: ' + env.fetches.length);

  // A product typed by hand into the dropdown cell is remembered and re-checked.
  list.getRange(3, g.L.product + 1).setValue('Five Roses All Purpose Flour 10 kg');
  g.onEditInstalled({ range: list.getRange(3, g.L.product + 1), value: 'Five Roses All Purpose Flour 10 kg' });
  assert.strictEqual(g.loadProducts_()['unicorn milk'].locked, true);
  assert.strictEqual(listCell(env, 3, 'status'), 'No match', list.dump(17));

  // Trip: tick Bought, record.
  list.getRange(2, g.L.bought + 1).setValue(true);
  assert.match(g.recordTrip_(), /\$2\.02 saved/);
  assert.strictEqual(listCell(env, 2, 'item'), 'unicorn milk');
  assert.strictEqual(env.ss.getSheetByName('Trips').getRange(2, 4).getValue(), 2.02);

  // Back to Links only: the formulas take over again and still agree.
  setSetting(env, 'Flyer lookup', 'Links only');
  g.runAll('back');
  ['F', 'N', 'O', 'P'].forEach(c => assert.ok(list.getRange(c + '1').getFormula(), c + '1 formula restored'));
  assert.strictEqual(listCell(env, 2, 'status'), 'Look up', 'unicorn milk has no deal typed');
});

test('automatic mode: shopping-day flag moves early-ending ads to "Shop early"', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  // Pre-choose the product, and shop only 4 days from now (after Buy-Low's ad ends).
  const products = g.loadProducts_();
  const p = g.newProduct_('flour');
  g.applyCandidate_(p, { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', sizeText: '10 kg', size: g.parseSizes('10 kg')[0] });
  products.flour = p; g.saveProducts_(products);
  setSetting(env, 'Shopping days', dayName(4));
  typeRow(env, 'List', g.L, 2, { item: 'flour' });
  g.runAll('test');
  assert.strictEqual(listCell(env, 2, 'status'), 'Shop early', env.ss.getSheetByName('List').dump(17));
  assert.match(listCell(env, 2, 'flag'), /before your .* trip/);
});

test('automatic mode: a broken source shows "Source down", blanks prices, flags the sheet and emails once', () => {
  const env = autoEnv(url => url.includes('/flyers?') ? jsonResponse(flyers) : jsonResponse('<html>blocked</html>'));
  const g = env.ctx;
  typeRow(env, 'List', g.L, 2, { item: 'flour' });
  g.runAll('test');
  assert.strictEqual(listCell(env, 2, 'status'), 'Source down');
  assert.strictEqual(listCell(env, 2, 'best'), '');
  assert.match(listCell(env, 2, 'why'), /not data/);
  assert.match(getSetting(env, 'Add-on script'), /^PROBLEM: /, 'the Checkout tab reads this and shows "Don\'t trust this list"');
  assert.strictEqual(env.mails.length, 1);
  g.runAll('again');
  assert.strictEqual(env.mails.length, 1, 'only one problem email per day');
  assert.match(env.ss.getSheetByName('Status').dump(4), /PROBLEM/);
});

test('automatic mode: staples are checked each run and alert by email once per ad', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  const products = g.loadProducts_();
  const p = g.newProduct_('flour');
  g.applyCandidate_(p, { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', sizeText: '10 kg', size: g.parseSizes('10 kg')[0] });
  products.flour = p; g.saveProducts_(products);
  typeRow(env, 'Staples', g.ST, 2, { item: 'flour', target: 13 });
  setSetting(env, 'Shopping days', EVERY_DAY);
  g.runAll('test');
  assert.strictEqual(stapleCell(env, 2, 'best'), 12.49);
  assert.match(stapleCell(env, 2, 'alert'), /GOOD PRICE: \$12\.49 at Buy-Low Foods/);
  assert.strictEqual(stapleCell(env, 2, 'link'), 'https://flipp.com/en-ca/item/1005');
  assert.strictEqual(env.mails.length, 1);
  assert.match(env.mails[0].subject, /staples on sale/);
  g.runAll('again');
  assert.strictEqual(env.mails.length, 1, 'no repeat email for the same ad');
});

test('automatic mode: the morning check costs one request, refreshes only when flyers changed, and flags a failure', () => {
  let current = JSON.parse(JSON.stringify(flyers));
  let broken = false;
  const env = autoEnv(url => {
    if (url.includes('/flyers?')) return broken ? jsonResponse('<html>blocked</html>') : jsonResponse(current);
    return okHandler(url);
  });
  const g = env.ctx;
  setSetting(env, 'Shopping days', dayName(3)); // today is not a shopping day
  typeRow(env, 'List', g.L, 2, { item: 'flour' });

  g.dailyCheck();                                // first morning: flyers are new to us, full refresh
  const afterFirst = env.fetches.length;
  assert.ok(afterFirst >= 2);
  assert.match(getSetting(env, 'Add-on script'), /^Installed ✓/);

  g.dailyCheck();                                // next morning, same flyers: one request, no refresh
  assert.strictEqual(env.fetches.length, afterFirst + 1);

  current.flyers[0].id = 777;                    // a new flyer appears
  g.dailyCheck();
  assert.ok(env.fetches.length > afterFirst + 2, 'refreshed after the flyers changed');

  broken = true;                                 // Flipp stops answering properly
  g.dailyCheck();
  assert.match(getSetting(env, 'Add-on script'), /^PROBLEM: /);
  assert.match(env.ss.getSheetByName('Status').dump(4), /Daily flyer check \| PROBLEM/);
  assert.strictEqual(env.mails.length, 1);
});

test('check data sources reports each source in plain words and makes no requests in Links only mode', () => {
  const env = linksEnv();
  const g = env.ctx;
  g.checkDataSources();
  const status = env.ss.getSheetByName('Status').dump(4);
  assert.match(status, /Flyer lookup \| OK .* Links only/);
  assert.match(status, /Check: Superstore lookup \| OK .* Off \(optional\)/);
  assert.match(status, /Check: Claude API key \| OK .* Not set yet/);
  assert.strictEqual(env.fetches.length, 0);
});
