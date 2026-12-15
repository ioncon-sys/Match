// The phone page in a real browser (Chromium, phone-sized), talking to the real server code
// (src/WebApp.js) running on the fake sheet. Skipped where Playwright is not installed.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { makeEnv } = require('./fakegas');

let chromium = null;
try { chromium = require('playwright').chromium; } catch (e) { /* not installed: the tests below are skipped */ }
const skip = chromium ? false : 'Playwright is not installed';

const todayYmd = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver' }).format(new Date());
const todayPlus = n => new Date(Date.parse(todayYmd()) + n * 86400000).toISOString().slice(0, 10);

// google.script.run, as the page sees it in Apps Script, wired to window.__server(name, args).
const BRIDGE = `window.google = { script: { run: (function make(ok, fail) {
  return new Proxy({}, { get: function (_, name) {
    if (name === 'withSuccessHandler') return function (f) { return make(f, fail); };
    if (name === 'withFailureHandler') return function (f) { return make(ok, f); };
    return function () { window.__server(name, Array.prototype.slice.call(arguments)).then(function (r) {
      if (r.threw) { if (fail) fail(new Error(r.threw)); } else if (ok) ok(r.value);
    }); };
  } });
})(null, null) } };`;

async function open(t, opts) {
  const env = makeEnv(url => { throw new Error('the page must not fetch: ' + url); });
  env.ctx.setup();
  const sh = env.ss.getSheetByName('Settings');
  for (let r = 2; r < 20; r++) if (sh.peek(r, 1).v === 'Shopping days') sh.getRange(r, 2).setValue('Mon, Tue, Wed, Thu, Fri, Sat, Sun');
  const calls = [], errors = [];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: 'America/Vancouver' }, opts || {}));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' })); // the page must work without its web font
  await page.exposeFunction('__server', async (name, args) => {
    calls.push(name);
    await new Promise(r => setTimeout(r, 40));
    if (env.down) return { threw: 'Network error' };
    try { return { value: JSON.parse(JSON.stringify(env.ctx[name](...args))) }; } catch (e) { return { threw: e.message }; }
  });
  await page.addInitScript(BRIDGE);
  await page.goto('file://' + path.join(__dirname, '..', 'web', 'page.html'));
  const noSideScroll = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
  return { env, page, calls, errors, noSideScroll };
}

test('page in a browser: add an item, save a deal, show it at the till, record the trip', { skip }, async (t) => {
  const { env, page, errors, noSideScroll } = await open(t);
  const list = page.locator('#view-list'), item = page.locator('#view-item'), till = page.locator('#view-till');

  await list.getByText('Your list is empty.').waitFor();
  await list.getByLabel('Add an item').fill('corn flour');
  await list.getByRole('button', { name: 'Add', exact: true }).click();
  await list.locator('.row', { hasText: 'corn flour' }).locator('.tag', { hasText: 'Look up' }).waitFor();
  assert.strictEqual(await list.getByLabel('Add an item').inputValue(), '', 'the box is ready for the next item');
  await noSideScroll();

  // Open the item and type a deal.
  await list.getByRole('button', { name: /corn flour/ }).click();
  await item.getByRole('heading', { name: 'corn flour' }).waitFor();
  assert.match(await item.getByRole('link', { name: 'Search this week’s flyers' }).getAttribute('href'), /^https:\/\/flipp\.com\/search\/corn%20flour\?postal_code=V5M2E9$/);
  assert.match(await item.getByRole('link', { name: 'Search Superstore' }).getAttribute('href'), /realcanadiansuperstore\.ca\/search\?search-bar=corn%20flour$/);
  await item.getByLabel('Exact product (brand and size)').fill('Maseca corn flour 1 kg');
  await item.getByLabel('Superstore price ($)').fill('5.99');
  await item.getByLabel('How many').fill('2');
  await item.getByLabel('Ad price ($)').fill('abc');
  await item.getByLabel('Ad price ($)').blur();
  await item.getByLabel('Store', { exact: true }).selectOption('Walmart');
  await item.getByText('Type the price as a number, like 4.49.').waitFor();
  await item.getByRole('button', { name: 'Save', exact: true }).click();
  assert.strictEqual(await item.getByLabel('Ad price ($)').getAttribute('aria-invalid'), 'true', 'a bad price stops the save and marks the field');
  assert.strictEqual(env.ss.getSheetByName('List').getRange('J2').getValue(), '');
  await item.getByLabel('Ad price ($)').fill('4.49');
  await item.getByLabel('Last day of the ad').fill(todayPlus(3));
  await item.getByLabel('Link to the ad').fill('https://flipp.com/en-ca/item/123');
  await item.getByRole('button', { name: 'Save', exact: true }).click();
  await item.locator('.tag', { hasText: 'Matched' }).waitFor();
  await item.getByText(/You save \$3\.00 on 2\./).waitFor();
  assert.strictEqual(env.ss.getSheetByName('List').getRange('F2').getValue(), 'Matched', 'the sheet agrees');
  await noSideScroll();

  // At the till: the price, the store and the ad to open.
  await page.getByRole('tab', { name: /At the till \(1\)/ }).click();
  await till.getByText('$3.00', { exact: true }).waitFor();
  const row = till.locator('.ticket > li', { hasText: 'Maseca corn flour 1 kg' });
  await row.getByText('$4.49', { exact: true }).waitFor();
  assert.strictEqual(await row.getByRole('link', { name: 'Open the ad' }).getAttribute('href'), 'https://flipp.com/en-ca/item/123');
  assert.strictEqual(await row.getByRole('link', { name: 'Open the ad' }).getAttribute('target'), '_blank');
  assert.ok(await till.getByRole('button', { name: 'Record this trip' }).isDisabled(), 'nothing bought yet');
  await noSideScroll();

  // Tick it, record the trip, and the list is clear again.
  await row.getByLabel('Bought: corn flour').check();
  await till.getByRole('button', { name: 'Record this trip' }).click();
  await till.getByRole('button', { name: 'Yes, record it' }).click();
  await till.getByText('Trip saved: 1 item, $3.00 saved with Ad Match.').waitFor();
  assert.strictEqual(env.ss.getSheetByName('Trips').getRange('D2').getValue(), 3);
  await page.getByRole('tab', { name: 'List' }).click();
  await list.getByText('Your list is empty.').waitFor();
  assert.deepStrictEqual(errors, []);
});

test('page in a browser: removing an item can be undone, and ticking is instant', { skip }, async (t) => {
  const { env, page, errors } = await open(t);
  env.ctx.pageAddItem('rice'); env.ctx.pageAddItem('eggs');
  env.ctx.pageSaveItem(2, 'rice', { qty: 1, staple: false, product: 'Basmati rice 2 kg', ss: '9.99', best: '7.99', store: 'Walmart', valid: todayPlus(2), link: '' });
  await page.reload();
  const list = page.locator('#view-list'), item = page.locator('#view-item');
  await list.locator('.row', { hasText: 'rice' }).locator('.tag', { hasText: 'Matched' }).waitFor();

  await list.getByRole('button', { name: /rice/ }).click();
  await item.getByRole('button', { name: 'Remove from the list' }).click();
  await list.getByText('rice is off the list.').waitFor();
  assert.strictEqual(await list.locator('.row').count(), 1);
  await list.getByRole('button', { name: 'Undo' }).click();
  await list.locator('.row', { hasText: 'rice' }).locator('.tag', { hasText: 'Matched' }).waitFor();
  assert.match(env.ss.getSheetByName('List').dump(13), /rice \| 1 \| false \| false \| Basmati rice 2 kg/, 'everything typed for it is back');

  await list.getByLabel('Bought: eggs').check();
  await list.getByRole('heading', { name: 'Bought' }).waitFor();
  assert.strictEqual(await list.locator('.row--bought').count(), 1);
  await page.waitForFunction(() => /Updated/.test(document.querySelector('#view-list .foot').textContent));
  assert.match(env.ss.getSheetByName('List').dump(4), /eggs \| 1 \| false \| true/, 'the tick reached the sheet');
  assert.deepStrictEqual(errors, []);
});

test('page in a browser: when the sheet cannot be reached the last list stays, clearly marked', { skip }, async (t) => {
  const { env, page } = await open(t);
  env.ctx.pageAddItem('rice');
  await page.reload();
  await page.locator('#view-list .row', { hasText: 'rice' }).waitFor();
  env.down = true;
  await page.reload();
  await page.locator('#view-list .row', { hasText: 'rice' }).waitFor();
  await page.getByText(/Could not update: Network error This is the list from/).first().waitFor();
  // A phone that has never loaded the list says what is wrong instead of showing an empty list.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('#view-list').getByText('Could not reach the sheet.').waitFor();
  env.down = false;
  await page.locator('#view-list').getByRole('button', { name: 'Try again' }).click();
  await page.locator('#view-list .row', { hasText: 'rice' }).waitFor();
});

test('page in a browser: on a wide screen the list and the till sit side by side', { skip }, async (t) => {
  const { env, page, noSideScroll } = await open(t, { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
  env.ctx.pageAddItem('rice');
  await page.reload();
  await page.locator('#view-list .row', { hasText: 'rice' }).waitFor();
  assert.ok(await page.locator('#view-till').isVisible());
  assert.ok(await page.locator('#view-list').isVisible());
  assert.ok(!(await page.locator('.tabs').isVisible()));
  await noSideScroll();
});
