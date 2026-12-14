const test = require('node:test');
const assert = require('node:assert');
const load = require('./load');
const fixture = require('./fixtures/flipp-search-flour.json');

const g = load();

test('dates and shopping days', () => {
  assert.strictEqual(g.ymd('2026-12-17T23:59:59-07:00'), '2026-12-17');
  assert.deepStrictEqual(Array.from(g.parseShoppingDays('Mon, Tue, Fri')), [1, 2, 5]);
  // 2026-12-14 is a Monday.
  assert.strictEqual(g.nextShoppingDay('2026-12-14', [1, 2, 5]), '2026-12-14');
  assert.strictEqual(g.nextShoppingDay('2026-12-16', [1, 2, 5]), '2026-12-18');
  assert.strictEqual(g.prettyDay('2026-12-18'), 'Fri Dec 18');
});

test('size parsing and comparison', () => {
  const s = g.parseSizes('Robin Hood Flour 10 kg');
  assert.strictEqual(s[0].min, 10000);
  assert.ok(g.sameSize(g.parseSizes('1.36 kg')[0], g.parseSizes('1360 g')[0]));
  assert.strictEqual(g.parseSizes('6 x 355 mL')[0].min, 2130);
  const r = g.parseSizes('Cheerios 400-570 g')[0];
  assert.strictEqual(r.min, 400); assert.strictEqual(r.max, 570);
  assert.ok(g.sizeInRange(g.parseSizes('430 g')[0], r));
});

test('price wording exclusions', () => {
  const ok = { name: 'x', price: 3.99, preText: '', postText: '', saleStory: 'Rollback' };
  assert.deepStrictEqual(Array.from(g.priceTextProblems(ok)), []);
  assert.match(g.priceTextProblems({ ...ok, saleStory: 'More Rewards Members Price' }).join(), /member/);
  assert.match(g.priceTextProblems({ ...ok, preText: '2 for' }).join(), /multi-buy/);
  assert.match(g.priceTextProblems({ ...ok, saleStory: 'Buy 2 get 1 free' }).join(), /multi-buy/);
  assert.match(g.priceTextProblems({ ...ok, postText: '/lb' }).join(), /weight/);
  assert.deepStrictEqual(Array.from(g.priceTextProblems({ ...ok, postText: '/lb' }, { allowPerWeight: true })), []);
  assert.match(g.priceTextProblems({ ...ok, saleStory: 'Clearance' }).join(), /clearance/);
  assert.match(g.priceTextProblems({ ...ok, price: null, saleStory: '30% off' }).join(), /percent/);
  assert.match(g.priceTextProblems({ ...ok, preText: 'From' }).join(), /from/);
});

const competitors = [
  { name: 'Walmart', match: true }, { name: 'Save-On-Foods', match: true }, { name: 'Safeway', match: true },
  { name: 'T&T Supermarket', match: true }, { name: 'Buy-Low Foods', match: true }, { name: 'Costco', match: false }
];
const product = { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', sizeText: '10 kg',
  size: null, superstorePrice: 15.49 };
product.size = g.parseSizes('10 kg')[0];

test('matcher picks the cheapest valid identical item', () => {
  const items = g.parseFlippSearch(fixture);
  const ctx = { today: '2026-12-14', shopDay: '2026-12-15', competitors };
  const r = g.findBestMatch(product, items, ctx);
  // Walmart 13.97 is the only clean match valid on Tue Dec 15... Buy-Low 12.49 also valid to Dec 15.
  assert.strictEqual(r.best.fi.store, 'Buy-Low Foods');
  assert.strictEqual(r.best.fi.price, 12.49);
  assert.strictEqual(r.superstoreSale.price, 13.5);
  const why = Object.fromEntries(r.considered.map(c => [c.fi.id, c.reasons.join('; ')]));
  assert.match(why['1002'], /member/);
  assert.match(why['1003'], /multi-buy/);
  assert.match(why['1004'], /different size/);
  assert.match(why['1007'], /does not match Costco/);
  assert.match(why['1008'], /brand/);
  assert.match(why['9001'], /online/);
});

test('shopping-day check flags ads that end before the trip', () => {
  const items = g.parseFlippSearch(fixture);
  // Next trip Friday Dec 18: Buy-Low ends Tue Dec 15, Walmart ends Thu Dec 17.
  const r = g.findBestMatch(product, items, { today: '2026-12-14', shopDay: '2026-12-18', competitors });
  assert.strictEqual(r.best, null);
  assert.strictEqual(r.early.fi.store, 'Buy-Low Foods');
  assert.match(r.early.notes.join(), /before your Fri Dec 18 trip/);
});

test('savings are capped at 4 units', () => {
  assert.strictEqual(g.savingsFor(15.49, 12.49, 6), 12);
  assert.strictEqual(g.savingsFor(15.49, 12.49, 1), 3);
  assert.strictEqual(g.savingsFor(null, 12.49, 1), null);
});

test('product picking prefers names that fit, and flyer regulars', () => {
  const cands = [
    { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', size: g.parseSizes('10 kg')[0], sizeText: '10 kg' },
    { name: 'Five Roses All Purpose Flour', brand: 'Five Roses', size: g.parseSizes('10 kg')[0], sizeText: '10 kg' },
    { name: 'Robin Hood Flour Tortilla Mix', brand: 'Robin Hood', size: g.parseSizes('1 kg')[0], sizeText: '1 kg' }
  ];
  const tie = g.choose(g.rankCandidates('all purpose flour', cands, {}));
  assert.strictEqual(tie.sure, false); // two equal brands: ask the person
  const hits = {}; hits[g.productKey(cands[0])] = 6;
  const picked = g.choose(g.rankCandidates('all purpose flour', cands, hits));
  assert.strictEqual(picked.pick.brand, 'Robin Hood');
  assert.strictEqual(picked.sure, true);
});

test('brand guessing and flyer-only candidates', () => {
  assert.strictEqual(g.guessBrand("Bob's Red Mill Corn Flour 680 g", ['corn', 'flour']), 'bobs red mill');
  assert.strictEqual(g.guessBrand('Corn Flour 1 kg', ['corn', 'flour']), '');
  const items = g.parseFlippSearch(fixture);
  const c = g.candidatesFromFlyers('flour', items);
  assert.ok(c.find(x => x.brand === 'robin hood all purpose' || x.brand === 'robin hood'));
});

test('format changes fail loudly', () => {
  assert.throws(() => g.parseFlippSearch({ results: [] }), /no "items" list/);
  assert.throws(() => g.parseFlippSearch({ items: [{}, {}, {}, {}, { name: 'x' }] }), /format changed/);
  assert.throws(() => g.parseFlippFlyers({ flyers: [] }), /no grocery flyers/);
  assert.throws(() => g.parseSuperstoreSearch({ foo: 1 }), /no product list/);
});

test('a different variety of the same brand is not counted', () => {
  const p = { name: 'Robin Hood All Purpose Flour', brand: 'Robin Hood', size: g.parseSizes('10 kg')[0] };
  const ww = g.identityCheck(p, { name: 'Robin Hood Whole Wheat Flour 10 kg', description: '' });
  assert.strictEqual(ww.ok, false);
  assert.match(ww.reasons.join(), /whole wheat/);
  const short = g.identityCheck(p, { name: 'Robin Hood Flour 10 kg', description: '' });
  assert.strictEqual(short.ok, true);
  assert.match(short.notes.join(), /check it is this variety/);
});

test('unbranded product does not match a branded ad', () => {
  const p = { name: 'Corn Flour', brand: '', size: g.parseSizes('1 kg')[0] };
  assert.match(g.identityCheck(p, { name: "Bob's Red Mill Corn Flour 1 kg" }).reasons.join(), /branded/);
  assert.strictEqual(g.identityCheck(p, { name: 'Corn Flour 1 kg' }).ok, true);
});

test('competitor house brands are never offered', () => {
  assert.ok(g.isCompetitorHouseBrand('great value', 'Great Value Flour'));
  assert.ok(g.isCompetitorHouseBrand('', 'Western Family Canola Oil 3 L'));
  assert.ok(!g.isCompetitorHouseBrand('robin hood', 'Robin Hood Flour'));
  assert.ok(!g.isCompetitorHouseBrand('no name', 'No Name Flour'));
});

test('recipe reply parsing and errors', () => {
  const items = g.parseRecipeResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"items":[{"item":"Cabbage","qty":0,"note":"","pantry":false}]}' }] });
  assert.strictEqual(items[0].item, 'cabbage');
  assert.strictEqual(items[0].qty, 1);
  assert.throws(() => g.parseRecipeResponse({ stop_reason: 'refusal', content: [] }), /declined/);
  assert.throws(() => g.parseRecipeResponse({ type: 'error', error: { message: 'bad key' } }), /bad key/);
});

test('typed dates', () => {
  assert.strictEqual(g.parseTypedDate('Dec 18', '2026-12-14'), '2026-12-18');
  assert.strictEqual(g.parseTypedDate('thu dec 18', '2026-12-14'), '2026-12-18');
  assert.strictEqual(g.parseTypedDate('Jan 2', '2026-12-28'), '2026-01-02'); // no guessing of the year
  assert.strictEqual(g.parseTypedDate('18 dec', '2026-12-14'), '2026-12-18');
  assert.strictEqual(g.parseTypedDate('2026-12-18', '2026-12-14'), '2026-12-18');
  assert.strictEqual(g.parseTypedDate('soon', '2026-12-14'), '');
});

test('text from outside can never start a formula in a cell', () => {
  assert.strictEqual(g.cellText('=IMPORTXML("http://x","//a")'), 'IMPORTXML("http://x","//a")');
  assert.strictEqual(g.cellText(' +1 for butter'), '1 for butter');
  assert.strictEqual(g.cellText('@SUM(A1)'), 'SUM(A1)');
  assert.strictEqual(g.cellText('Robin Hood Flour'), 'Robin Hood Flour');
  assert.strictEqual(g.cellText(null), '');
  const items = g.parseRecipeResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"items":[{"item":"=HYPERLINK(1)","qty":1,"note":"","pantry":false}]}' }] });
  assert.strictEqual(items[0].item, 'hyperlink(1)');
});
