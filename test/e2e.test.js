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
  for (let r = 2; r < 20; r++) if (sh.cell(r, 1).v === name) { sh.cell(r, 2).v = value; return; }
  throw new Error('no setting ' + name);
}

// These tests cover the optional Automatic mode (off by default).
function autoEnv(handler) {
  const env = makeEnv(handler);
  env.ctx.ensureTabs_();
  setSetting(env, 'Flyer lookup', 'Automatic');
  return env;
}

function listCell(env, row, header) {
  const L = env.ctx.L;
  return env.ss.getSheetByName('List').cell(row, L[header] + 1);
}

test('automatic mode, full loop: pick product, match, checkout, history, trip', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  g.ensureTabs_();
  // Shopping day: every day, so the ad valid today counts as "Matched".
  const settings = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 15; r++) if (settings.cell(r, 1).v === 'Shopping days') settings.cell(r, 2).v = 'Mon, Tue, Wed, Thu, Fri, Sat, Sun';
  // Confirm Walmart & Buy-Low in store.
  for (let r = 2; r < 40; r++) if (['Walmart', 'Buy-Low Foods'].includes(settings.cell(r, 1).v)) settings.cell(r, 3).v = true;

  const list = env.ss.getSheetByName('List');
  list.cell(2, 1).v = 'all purpose flour'; list.cell(2, 2).v = 2;
  list.cell(3, 1).v = 'unicorn milk'; list.cell(3, 2).v = 1;

  const msg = g.runAll('test');
  assert.match(msg, /2 item\(s\) checked/);
  // Robin Hood AP flour shows up in the most flyers, so it's picked without asking (smarter picks).
  assert.strictEqual(listCell(env, 2, 'status').v, 'Matched', list.dump(14));
  assert.match(listCell(env, 2, 'product').v, /^Robin Hood All Purpose Flour · 10 kg/);
  assert.strictEqual(listCell(env, 3, 'status').v, 'Not found');
  const choices = listCell(env, 2, 'product').dv.list;
  assert.ok(choices.length >= 2, 'dropdown has alternatives');
  assert.ok(!choices.some(c => /great value/i.test(c)), 'Walmart house brand never offered: ' + choices.join(' / '));
  assert.strictEqual(listCell(env, 2, 'best').v, 12.49);
  assert.strictEqual(listCell(env, 2, 'store').v, 'Buy-Low Foods');
  assert.match(listCell(env, 2, 'flyer').f, /HYPERLINK\("https:\/\/flipp\.com\/en-ca\/item\/1005"/);
  // Superstore's own flyer price (13.50) is the shelf price to beat: (13.50 - 12.49) x 2.
  assert.strictEqual(listCell(env, 2, 'superstore').v, 13.5);
  assert.strictEqual(listCell(env, 2, 'savings').v, 2.02);

  const checkout = env.ss.getSheetByName('Checkout').dump(6);
  assert.match(checkout, /Show the cashier/);
  assert.match(checkout, /Buy-Low Foods/);
  assert.match(checkout, /Open ad/);
  assert.match(checkout, /Possible savings this trip: \$2\.02/);

  const history = env.ss.getSheetByName('History');
  assert.ok(history.getLastRow() > 3, 'prices kept in History');
  assert.match(history.dump(10), /Buy-Low Foods \| Robin Hood Flour 10 kg \| 12\.49 \| flyer .*\| Yes/);
  assert.match(history.dump(10), /Save-On-Foods .*\| No \| .*member/);

  // Requests stay light: 1 flyer list + 2 searches + 1 search after the pick.
  assert.ok(env.fetches.length <= 5, 'requests: ' + env.fetches.length);

  // A product typed by hand into the dropdown cell is remembered and re-checked.
  list.cell(3, g.L.product + 1).v = 'Five Roses All Purpose Flour 10 kg';
  list.cell(3, 1).v = 'unicorn milk';
  g.onEditInstalled({ range: list.getRange(3, g.L.product + 1), value: 'Five Roses All Purpose Flour 10 kg' });
  assert.strictEqual(g.loadProducts_()['unicorn milk'].locked, true);
  assert.strictEqual(listCell(env, 3, 'status').v, 'No match', list.dump(14));

  // Trip: tick Bought, record.
  list.cell(2, g.L.bought + 1).v = true;
  const tripMsg = g.recordTrip_();
  assert.match(tripMsg, /\$2\.02 saved/);
  assert.strictEqual(env.ss.getSheetByName('List').cell(2, 1).v, 'unicorn milk');
  assert.strictEqual(env.ss.getSheetByName('Trips').cell(2, 4).v, 2.02);
});

test('shopping-day flag moves early-ending ads to "Shop early"', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  g.ensureTabs_();
  // Pre-choose the product, and shop only 4 days from now (after Buy-Low's ad ends).
  const products = g.loadProducts_();
  const p = g.newProduct_('flour');
  g.applyCandidate_(p, { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', sizeText: '10 kg', size: g.parseSizes('10 kg')[0] });
  products.flour = p; g.saveProducts_(products);
  const settings = env.ss.getSheetByName('Settings');
  const inFour = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][(new Date().getDay() + 4) % 7];
  for (let r = 2; r < 15; r++) if (settings.cell(r, 1).v === 'Shopping days') settings.cell(r, 2).v = inFour;
  env.ss.getSheetByName('List').cell(2, 1).v = 'flour';
  g.runAll('test');
  assert.strictEqual(listCell(env, 2, 'status').v, 'Shop early', env.ss.getSheetByName('List').dump(14));
  assert.match(listCell(env, 2, 'flag').v, /before your .* trip/);
  assert.match(env.ss.getSheetByName('Checkout').dump(6), /Shop early/);
});

test('a broken source shows "Source down", blanks prices and emails once', () => {
  const env = autoEnv(url => url.includes('/flyers?') ? jsonResponse(flyers) : jsonResponse('<html>blocked</html>'));
  const g = env.ctx;
  g.ensureTabs_();
  env.ss.getSheetByName('List').cell(2, 1).v = 'flour';
  g.runAll('test');
  assert.strictEqual(listCell(env, 2, 'status').v, 'Source down');
  assert.strictEqual(listCell(env, 2, 'best').v, '');
  assert.match(listCell(env, 2, 'why').v, /not data/);
  assert.match(env.ss.getSheetByName('Checkout').dump(6), /Don't trust this list/);
  assert.strictEqual(env.mails.length, 1);
  g.runAll('again');
  assert.strictEqual(env.mails.length, 1, 'only one problem email per day');
  assert.match(env.ss.getSheetByName('Status').dump(4), /PROBLEM/);
});

test('staples alert by email when under target, once per ad', () => {
  const env = autoEnv(okHandler);
  const g = env.ctx;
  g.ensureTabs_();
  const products = g.loadProducts_();
  const p = g.newProduct_('flour');
  g.applyCandidate_(p, { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', sizeText: '10 kg', size: g.parseSizes('10 kg')[0] });
  products.flour = p; g.saveProducts_(products);
  const staples = env.ss.getSheetByName('Staples');
  staples.cell(2, 1).v = 'flour'; staples.cell(2, 2).v = 13;
  const settings = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 15; r++) if (settings.cell(r, 1).v === 'Shopping days') settings.cell(r, 2).v = 'Mon, Tue, Wed, Thu, Fri, Sat, Sun';
  g.runAll('test');
  assert.match(staples.cell(2, 10).v, /GOOD PRICE: \$12\.49 at Buy-Low Foods/);
  assert.strictEqual(env.mails.length, 1);
  assert.match(env.mails[0].subject, /staples on sale/);
  g.runAll('again');
  assert.strictEqual(env.mails.length, 1, 'no repeat email for the same ad');
});

test('recipe import adds new ingredients, skips pantry and duplicates', () => {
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
          { item: 'cooking oil', qty: 1, note: '', pantry: false }] }) }] });
    }
    return okHandler(url);
  });
  const g = env.ctx;
  g.ensureTabs_();
  env.props.ANTHROPIC_API_KEY = 'sk-ant-test';
  env.ss.getSheetByName('List').cell(2, 1).v = 'cabbage';
  env.ss.getSheetByName('Recipe').cell(4, 1).v = 'Sunday: chicken drumsticks, cabbage, egg drop soup';
  const msg = g.addRecipe_();
  assert.match(msg, /1 ingredient/);
  assert.strictEqual(env.ss.getSheetByName('List').cell(3, 1).v, 'chicken drumsticks');
  assert.match(env.ss.getSheetByName('Recipe').cell(7, 1).v, /Skipped: salt \(always have\), cabbage \(already on list\), cooking oil \(always have\)/);
});

test('recipe without a key explains what to do', () => {
  const env = makeEnv(okHandler);
  const g = env.ctx;
  g.ensureTabs_();
  env.ss.getSheetByName('Recipe').cell(4, 1).v = 'pancakes';
  assert.match(g.addRecipe_(), /No Claude API key/);
});

// ---------- Links only mode (the default) ----------

function todayPlus(n) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver' }).format(new Date());
  return new Date(Date.parse(today) + n * 86400000).toISOString().slice(0, 10);
}

function noWeb(url) { throw new Error('links-only mode must not fetch: ' + url); }

function linksEnv() {
  const env = makeEnv(noWeb);
  env.ctx.ensureTabs_();
  setSetting(env, 'Shopping days', 'Mon, Tue, Wed, Thu, Fri, Sat, Sun');
  return env;
}

test('links only: new item gets search links and makes no web requests', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  list.cell(2, 1).v = 'corn flour';
  g.onEditInstalled({ range: list.getRange(2, 1), value: 'corn flour' });
  assert.strictEqual(listCell(env, 2, 'status').v, 'Look up');
  assert.strictEqual(listCell(env, 2, 'searchFlyers').f, '=HYPERLINK("https://flipp.com/search/corn%20flour?postal_code=V5M2E9","Search flyers")');
  assert.match(listCell(env, 2, 'searchSs').f, /realcanadiansuperstore\.ca\/search\?search-bar=corn%20flour/);
  assert.strictEqual(listCell(env, 2, 'qty').v, 1);
  assert.strictEqual(env.fetches.length, 0);
  assert.match(env.ss.getSheetByName('Checkout').dump(6), /1 item\(s\) not looked up yet/);
  assert.match(env.ss.getSheetByName('Status').dump(4), /Flyer lookup \| OK/);
});

test('links only: a typed deal is checked against the rules', () => {
  const env = linksEnv();
  const g = env.ctx;
  const list = env.ss.getSheetByName('List');
  const L = g.L;
  const type = (row, vals) => { for (const k in vals) list.cell(row, L[k] + 1).v = vals[k]; };

  type(2, { item: 'flour', qty: 6, product: 'Robin Hood All Purpose Flour 10 kg', superstore: 15.49, best: 12.49, store: 'Walmart',
    valid: todayPlus(3), flyer: 'https://flipp.com/en-ca/item/123' });
  type(3, { item: 'ketchup', qty: 1, superstore: 7.49, best: 4.97, store: 'Costco', valid: todayPlus(3) });
  type(4, { item: 'mayo', qty: 1, superstore: 6.49, best: 6.99, store: 'Safeway', valid: todayPlus(3) });
  type(5, { item: 'rice', qty: 1, superstore: 14.99, best: 12.29, store: 'Save-On-Foods', valid: todayPlus(-1) });
  type(6, { item: 'butter', qty: 1, best: 4.99, store: 'Bobs Corner Shop', valid: todayPlus(2) });
  type(7, { item: 'eggs', qty: 1, best: 3.99, store: 'Walmart' });
  g.runAll('test');

  assert.strictEqual(listCell(env, 2, 'status').v, 'Matched', list.dump(17));
  assert.strictEqual(listCell(env, 2, 'savings').v, 12); // (15.49 - 12.49) x 4, capped
  assert.match(listCell(env, 2, 'flag').v, /limit is 4/);
  assert.match(listCell(env, 2, 'flag').v, /Walmart not yet confirmed/);
  assert.match(listCell(env, 2, 'searchFlyers').f, /Robin%20Hood%20All%20Purpose%20Flour%2010%20kg/);
  assert.strictEqual(listCell(env, 3, 'status').v, 'No match');
  assert.match(listCell(env, 3, 'why').v, /does not match Costco/);
  assert.match(listCell(env, 4, 'why').v, /Not cheaper/);
  assert.strictEqual(listCell(env, 5, 'status').v, 'Ad ended');
  assert.match(listCell(env, 6, 'why').v, /not on your competitor list/);
  assert.strictEqual(listCell(env, 7, 'status').v, 'Needs date');

  const checkout = env.ss.getSheetByName('Checkout').dump(6);
  assert.match(checkout, /Robin Hood All Purpose Flour 10 kg \| 12\.49 \| Walmart/);
  assert.match(checkout, /https:\/\/flipp\.com\/en-ca\/item\/123/);
  assert.ok(!/Costco/.test(checkout));
  assert.match(checkout, /Possible savings this trip: \$12\.00/);
  assert.match(env.ss.getSheetByName('History').dump(11), /flour \| Walmart \| typed: Robin Hood All Purpose Flour 10 kg \| 12\.49 \| flyer .* Yes/);
  assert.strictEqual(env.fetches.length, 0);

  // The Superstore price is remembered for the next time the item is added.
  assert.strictEqual(g.loadProducts_().flour.ssPrice, 15.49);
  type(8, { item: 'Flour', qty: 1 });
  g.runAll('again');
  assert.strictEqual(listCell(env, 8, 'superstore').v, 15.49);
  assert.strictEqual(listCell(env, 8, 'product').v, '');
  assert.match(listCell(env, 8, 'searchFlyers').f, /Robin%20Hood/);
});

test('links only: shopping-day flag and staple alert from a typed deal', () => {
  const env = linksEnv();
  const g = env.ctx;
  const inFour = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][(new Date(todayPlus(4) + 'T12:00:00Z').getUTCDay())];
  setSetting(env, 'Shopping days', inFour);
  const list = env.ss.getSheetByName('List');
  const L = g.L;
  const vals = { item: 'coffee', qty: 1, staple: true, superstore: 19.99, best: 12.99, store: 'Safeway', valid: todayPlus(2) };
  for (const k in vals) list.cell(2, L[k] + 1).v = vals[k];
  const staples = env.ss.getSheetByName('Staples');
  g.runAll('test');
  assert.strictEqual(listCell(env, 2, 'status').v, 'Shop early');
  assert.match(listCell(env, 2, 'flag').v, /before your .* trip/);
  assert.match(env.ss.getSheetByName('Checkout').dump(6), /Shop early/);
  assert.strictEqual(staples.cell(2, 1).v, 'coffee');
  staples.cell(2, 2).v = 13; // target
  g.runAll('again');
  assert.match(staples.cell(2, 10).v, /GOOD PRICE: \$12\.99 at Safeway/);
  assert.match(staples.cell(2, 12).f, /flipp\.com\/search\/coffee/);
  assert.strictEqual(env.mails.length, 1);
});
