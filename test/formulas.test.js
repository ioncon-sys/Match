// The sheet formulas (Formulas.js) are the live engine; Match.js holds the same rules in
// JavaScript. This test replays rows that were typed into the real Google Sheet and checks
// the JavaScript gives exactly what the sheet's formulas gave.
const test = require('node:test');
const assert = require('node:assert');
const load = require('./load');
const cases = require('./fixtures/formula-cases.json');
const live = require('./fixtures/formula-live.json');

const ctx = load();
const competitors = ctx.COMPETITOR_DEFAULTS.map(c => ({ name: c[0], match: c[1] === 'Yes', confirmed: live.confirmed.includes(c[0]) }));
const env = { today: live.today, shopDay: live.shopDay, competitors };

// Sheets turns typed dates into date cells; give the JavaScript the same thing.
function asCell(v) {
  if (live.sheetDates[v]) v = live.sheetDates[v];
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00-08:00') : v;
}

test('List rules: JavaScript matches the live sheet on every recorded row', () => {
  assert.strictEqual(cases.cases.length, live.list.length);
  cases.cases.forEach((c, i) => {
    const [item, qty, bought, , ss, best, store, valid, link] = c;
    const got = ctx.listRowResult({ item, qty, bought, ss, best, store, valid: asCell(valid), link }, env);
    assert.deepStrictEqual([got.status, got.savings, got.flag, got.why], live.list[i], 'row ' + (i + 2) + ' (' + item + ')');
  });
});

test('Staples rules: JavaScript matches the live sheet on every recorded row', () => {
  live.staples.forEach(s => {
    const [item, target, , best, store, valid, link, low] = s.in;
    const got = ctx.stapleRowResult({ item, target, best, store, valid: asCell(valid), link, low }, env);
    assert.deepStrictEqual([got.status, got.alert], [s.status, s.alert], item);
  });
});

test('every formula is balanced and starts with "="', () => {
  const all = Object.values(ctx.listFormulas()).concat(Object.values(ctx.stapleFormulas()),
    [ctx.fxCheckoutList(), ctx.fxCheckoutLinks(), ctx.fxCheckoutSummary(), ctx.fxCheckoutHealth(), ctx.fxNextShoppingDay()]);
  all.forEach(f => {
    assert.ok(f.startsWith('='), f.slice(0, 40));
    let depth = 0, inStr = false;
    for (let i = 0; i < f.length; i++) {
      const ch = f[i];
      if (ch === '"') inStr = !inStr;
      else if (!inStr && (ch === '(' || ch === '{')) depth++;
      else if (!inStr && (ch === ')' || ch === '}')) depth--;
      assert.ok(depth >= 0, 'closes too early: ' + f.slice(0, 60));
    }
    assert.strictEqual(depth, 0, 'unbalanced: ' + f.slice(0, 60));
    assert.strictEqual(inStr, false, 'open quote: ' + f.slice(0, 60));
  });
});
