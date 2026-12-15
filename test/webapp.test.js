// The phone page's server side (src/WebApp.js) against the fake Apps Script environment:
// what the page is told, and what each of its actions writes to the sheet.
const test = require('node:test');
const assert = require('node:assert');
const { makeEnv } = require('./fakegas');

const EVERY_DAY = 'Mon, Tue, Wed, Thu, Fri, Sat, Sun';
const todayYmd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver' }).format(new Date());
const todayPlus = n => new Date(Date.parse(todayYmd()) + n * 86400000).toISOString().slice(0, 10);
const plain = x => JSON.parse(JSON.stringify(x)); // what google.script.run would hand the page

function setSetting(env, name, value) {
  const sh = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 20; r++) if (sh.peek(r, 1).v === name) { sh.getRange(r, 2).setValue(value); return; }
  throw new Error('no setting ' + name);
}
function pageEnv() {
  const env = makeEnv(url => { throw new Error('the page must not fetch: ' + url); });
  env.ctx.setup();
  setSetting(env, 'Shopping days', EVERY_DAY);
  return env;
}
const cell = (env, row, name) => env.ss.getSheetByName('List').getRange(row, env.ctx.L[name] + 1).getValue();
const deal = (over) => Object.assign({ qty: 1, staple: false, product: 'Maseca corn flour 1 kg', ss: '5.99', best: '4.49', store: 'Walmart',
  valid: todayPlus(3), link: 'https://flipp.com/en-ca/item/123' }, over || {});

test('page: opening the web address serves the page', () => {
  const env = pageEnv();
  env.ctx.PAGE_HTML = '<!DOCTYPE html><title>x</title>';
  const out = env.ctx.doGet();
  assert.strictEqual(out.title, 'Price Match');
  assert.strictEqual(out.meta.viewport, 'width=device-width, initial-scale=1');
  assert.match(out.getContent(), /^<!DOCTYPE html>/);
});

test('page: adding an item puts it on a free row, and the same item is not added twice', () => {
  const env = pageEnv(), g = env.ctx;
  let s = plain(g.pageAddItem('  corn   flour '));
  assert.strictEqual(s.error, '');
  assert.strictEqual(s.items.length, 1);
  assert.deepStrictEqual([s.items[0].item, s.items[0].qty, s.items[0].status, s.items[0].row], ['corn flour', 1, 'Look up', 2]);
  assert.match(s.items[0].why, /^Flyers not checked yet/, 'the reason is said the page\'s way, not the sheet\'s');
  assert.match(s.items[0].flyersUrl, /^https:\/\/flipp\.com\/search\/corn%20flour\?postal_code=V5M2E9$/);
  assert.match(s.items[0].superstoreUrl, /realcanadiansuperstore\.ca\/search\?search-bar=corn%20flour$/);
  s = plain(g.pageAddItem('Corn Flour'));
  assert.strictEqual(s.items.length, 1);
  assert.strictEqual(s.message, 'Corn Flour is already on the list.');
  assert.strictEqual(plain(g.pageAddItem('   ')).error, 'Type an item first.');
  assert.strictEqual(plain(g.pageAddItem('=IMPORTXML("http://x")')).items[1].item, 'IMPORTXML("http://x")', 'a formula typed as an item is stored as plain text');
});

test('page: saving a deal gives the same verdict as the sheet, and the till total adds up', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('corn flour');
  const s = plain(g.pageSaveItem(2, 'corn flour', deal({ qty: 2 })));
  assert.strictEqual(s.error, '');
  const it = s.items[0];
  assert.deepStrictEqual([it.status, it.savings, it.best, it.ss, it.store, it.valid, it.qty], ['Matched', 3, 4.49, 5.99, 'Walmart', todayPlus(3), 2]);
  assert.match(it.flag, /Walmart not yet confirmed/);
  assert.deepStrictEqual(s.summary, { matched: 1, savings: 3, todo: 0, ended: 0, bought: 0 });
  // The sheet holds a real date and a number, exactly as if typed there.
  assert.ok(cell(env, 2, 'valid') instanceof env.ss.DateClass);
  assert.strictEqual(cell(env, 2, 'best'), 4.49);
  assert.strictEqual(cell(env, 2, 'status'), 'Matched');
  assert.notStrictEqual(env.ss.getSheetByName('List').getRange('F1').getValue(), '#REF!', 'nothing was written into a formula column');
  // The product and shelf price are remembered, as they are when typed in the sheet.
  assert.match(env.ss.getSheetByName('Products').dump(8), /corn flour \| Maseca corn flour 1 kg/);
});

test('page: a store Superstore does not match, a dearer ad and a past date all say why', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice');
  let it = plain(g.pageSaveItem(2, 'rice', deal({ store: 'Costco' }))).items[0];
  assert.deepStrictEqual([it.status, it.why], ['No match', 'Superstore does not match Costco (Settings).']);
  it = plain(g.pageSaveItem(2, 'rice', deal({ best: '6.49' }))).items[0];
  assert.deepStrictEqual([it.status, it.why], ['No match', 'Not cheaper than Superstore ($5.99).']);
  it = plain(g.pageSaveItem(2, 'rice', deal({ valid: todayPlus(-2) }))).items[0];
  assert.strictEqual(it.status, 'Ad ended');
  it = plain(g.pageSaveItem(2, 'rice', deal({ valid: '' }))).items[0];
  assert.deepStrictEqual([it.status, it.why], ['Needs date', 'Pick the last day of the ad.']);
});

test('page: bad input is refused with a sentence, and nothing is written', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice');
  const tries = [
    [{ best: 'four' }, 'Type the ad price as a number, like 4.49.'],
    [{ ss: '-2' }, 'Type the Superstore price as a number, like 4.49.'],
    [{ valid: 'Dec 18' }, 'Pick the ad\'s last day from the calendar.'],
    [{ link: 'javascript:alert(1)' }, 'The ad link should start with https:// and have no spaces.']
  ];
  tries.forEach(([over, msg]) => {
    const s = plain(g.pageSaveItem(2, 'rice', deal(over)));
    assert.strictEqual(s.error, msg);
    assert.strictEqual(cell(env, 2, 'best'), '', 'nothing saved after: ' + msg);
  });
  assert.strictEqual(plain(g.pageSaveItem(2, 'rice', deal({ best: '$4,49' }))).items[0].best, 4.49, 'a dollar sign and a comma are understood');
});

test('page: a change still lands on the right item after rows have moved', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice'); g.pageAddItem('eggs');
  env.ss.getSheetByName('List').insertRowsAfter(1, 1); // someone inserts a row at the top of the sheet
  let s = plain(g.pageSaveItem(3, 'eggs', deal({ product: 'Large eggs 12' })));
  assert.strictEqual(s.error, '');
  assert.deepStrictEqual(s.items.map(i => [i.row, i.item, i.status]), [[3, 'rice', 'Look up'], [4, 'eggs', 'Matched']]);
  s = plain(g.pageSetBought(2, 'rice', true));
  assert.strictEqual(s.items[0].bought, true);
  assert.strictEqual(s.items[0].status, 'Bought');
  assert.strictEqual(plain(g.pageSaveItem(3, 'milk', deal())).error, 'That item is no longer on the list. The list below is up to date.');
});

test('page: removing an item can be undone with everything that was typed for it', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice'); g.pageAddItem('eggs');
  const before = plain(g.pageSaveItem(2, 'rice', deal({ qty: 3, staple: true }))).items[0];
  let s = plain(g.pageRemoveItem(2, 'rice'));
  assert.deepStrictEqual(s.items.map(i => i.item), ['eggs']);
  assert.strictEqual(env.ss.getSheetByName('List').getMaxRows(), 1000, 'the sheet keeps its row count');
  s = plain(g.pageRestoreItem(before));
  const back = s.items.filter(i => i.item === 'rice')[0];
  ['qty', 'staple', 'product', 'ss', 'best', 'store', 'valid', 'link', 'status', 'savings'].forEach(k => assert.deepStrictEqual(back[k], before[k], k));
});

test('page: a one-off shopping day turns a match into "Shop early", and clearing it goes back', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice');
  g.pageSaveItem(2, 'rice', deal({ valid: todayPlus(2) }));
  let s = plain(g.pageSetTrip(todayPlus(5)));
  assert.deepStrictEqual([s.error, s.shopDay, s.oneOff, s.items[0].status], ['', todayPlus(5), todayPlus(5), 'Shop early']);
  assert.strictEqual(plain(g.pageSetTrip(todayPlus(-1))).error, 'That day has passed. Pick today or a later day.');
  s = plain(g.pageSetTrip(''));
  assert.deepStrictEqual([s.shopDay, s.oneOff, s.items[0].status], [todayYmd(), '', 'Matched']);
});

test('page: recording the trip saves the savings, clears bought items and shows the year so far', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice'); g.pageAddItem('eggs');
  g.pageSaveItem(2, 'rice', deal());
  assert.match(plain(g.pageRecordTrip()).message, /^Tick "Bought"/);
  g.pageSetBought(2, 'rice', true);
  const s = plain(g.pageRecordTrip());
  assert.strictEqual(s.message, 'Trip saved: 1 item, $1.50 saved with Ad Match.');
  assert.deepStrictEqual(s.items.map(i => i.item), ['eggs']);
  assert.deepStrictEqual(s.year, { saved: 1.5, trips: 1 });
});

test('page: a staple at a good price shows under Stock up', () => {
  const env = pageEnv(), g = env.ctx;
  const st = env.ss.getSheetByName('Staples'), ST = g.ST;
  const put = (k, v) => st.getRange(2, ST[k] + 1).setValue(v);
  put('item', 'butter'); put('target', 5); put('best', 4.49); put('store', 'Walmart');
  put('valid', new env.ss.DateClass(todayPlus(3) + 'T12:00:00-08:00')); put('link', 'https://flipp.com/en-ca/item/9');
  const s = plain(g.pageLoad());
  assert.strictEqual(s.stock.length, 1);
  assert.deepStrictEqual([s.stock[0].name, s.stock[0].price, s.stock[0].store, s.stock[0].link], ['butter', 4.49, 'Walmart', 'https://flipp.com/en-ca/item/9']);
});

test('page: moved columns stop every change and the page is told why', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice');
  env.ss.getSheetByName('List').insertColumnsAfter(2, 1);
  const s = plain(g.pageAddItem('eggs'));
  assert.match(s.problem, /columns have moved/);
  assert.match(s.error, /columns have moved/);
  assert.deepStrictEqual(s.items, []);
});

test('page: a busy sheet says so instead of saving half a change', () => {
  const env = pageEnv(), g = env.ctx;
  g.pageAddItem('rice');
  env.state.lockBusy = true;
  const s = plain(g.pageSaveItem(2, 'rice', deal()));
  assert.strictEqual(s.error, 'The sheet is busy with another update. Try again in a minute.');
  assert.strictEqual(s.items[0].status, 'Look up');
});

test('page: the store picker lists the Settings stores with how Superstore treats each', () => {
  const env = pageEnv(), g = env.ctx;
  const stores = plain(g.pageLoad()).stores;
  const kind = name => stores.filter(s => s.name === name)[0].kind;
  assert.deepStrictEqual([kind('Walmart'), kind('Costco'), kind('Superstore (its own sale)')], ['yes?', 'no', 'ss']);
});
