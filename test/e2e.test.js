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

function listCell(env, row, header) {
  const L = env.ctx.L;
  return env.ss.getSheetByName('List').cell(row, L[header] + 1);
}

test('full loop: pick product, match, checkout, history, trip', () => {
  const env = makeEnv(okHandler);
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
  const env = makeEnv(okHandler);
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
  const env = makeEnv(url => url.includes('/flyers?') ? jsonResponse(flyers) : jsonResponse('<html>blocked</html>'));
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
  const env = makeEnv(okHandler);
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
