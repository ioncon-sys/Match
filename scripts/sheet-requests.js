// Turns the layout in src/Layout.js into Google Sheets API batchUpdate requests.
// Usage: node scripts/sheet-requests.js [tabKey ...] > requests.json
// Used to build the live sheet without the script; the script's own setup reads the same layout.
const load = require('../test/load');
const ctx = load();

const SHEET_ID = { start: 101, list: 102, checkout: 103, staples: 104, recipe: 105, settings: 106, trips: 107, products: 108, history: 109, status: 110 };

function rgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  const f = x => Math.round(x / 255 * 1000) / 1000;
  return { red: f((n >> 16) & 255), green: f((n >> 8) & 255), blue: f(n & 255) };
}
function cellValue(v) {
  if (typeof v === 'boolean') return { boolValue: v };
  if (typeof v === 'number') return { numberValue: v };
  if (typeof v === 'string' && v.charAt(0) === '=') return { formulaValue: v };
  return { stringValue: String(v) };
}
function grid(sheetId, o) {
  return { sheetId, startRowIndex: o.row - 1, endRowIndex: o.row - 1 + (o.rows || 1), startColumnIndex: o.col - 1, endColumnIndex: o.col - 1 + (o.cols || 1) };
}
function numberType(p) { return /[dmy]/.test(p.replace(/\$/g, '')) && !/0/.test(p) ? 'DATE' : /\$/.test(p) ? 'CURRENCY' : 'NUMBER'; }

function requestsFor(tabKey, index) {
  const sheetId = SHEET_ID[tabKey];
  const out = [];
  ctx.layoutOps(tabKey).forEach(o => {
    if (o.op === 'tab') {
      const gp = { rowCount: o.rows, columnCount: o.cols, frozenRowCount: o.frozen || 0, frozenColumnCount: o.frozenCols || 0 };
      if (o.hideGrid) gp.hideGridlines = true;
      out.push({ addSheet: { properties: { sheetId, title: o.tab, gridProperties: gp } } });
    } else if (o.op === 'values') {
      out.push({ updateCells: { start: { sheetId, rowIndex: o.row - 1, columnIndex: o.col - 1 },
        rows: o.values.map(r => ({ values: r.map(v => ({ userEnteredValue: cellValue(v) })) })), fields: 'userEnteredValue' } });
    } else if (o.op === 'format') {
      const f = {}, fields = [];
      const tf = {};
      if (o.bold !== undefined) { tf.bold = o.bold; fields.push('textFormat.bold'); }
      if (o.italic !== undefined) { tf.italic = o.italic; fields.push('textFormat.italic'); }
      if (o.size) { tf.fontSize = o.size; fields.push('textFormat.fontSize'); }
      if (o.color) { tf.foregroundColorStyle = { rgbColor: rgb(o.color) }; fields.push('textFormat.foregroundColorStyle'); }
      if (Object.keys(tf).length) f.textFormat = tf;
      if (o.bg) { f.backgroundColorStyle = { rgbColor: rgb(o.bg) }; fields.push('backgroundColorStyle'); }
      if (o.wrap) { f.wrapStrategy = 'WRAP'; fields.push('wrapStrategy'); }
      if (o.valign) { f.verticalAlignment = o.valign.toUpperCase(); fields.push('verticalAlignment'); }
      if (o.align) { f.horizontalAlignment = o.align.toUpperCase(); fields.push('horizontalAlignment'); }
      if (o.numberFormat) { f.numberFormat = { type: numberType(o.numberFormat), pattern: o.numberFormat }; fields.push('numberFormat'); }
      out.push({ repeatCell: { range: grid(sheetId, o), cell: { userEnteredFormat: f }, fields: fields.map(x => 'userEnteredFormat.' + x).join(',') } });
    } else if (o.op === 'width') {
      out.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: o.col - 1, endIndex: o.col }, properties: { pixelSize: o.px }, fields: 'pixelSize' } });
    } else if (o.op === 'rowHeight') {
      out.push({ updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: o.row - 1, endIndex: o.row }, properties: { pixelSize: o.px }, fields: 'pixelSize' } });
    } else if (o.op === 'checkbox') {
      out.push({ repeatCell: { range: grid(sheetId, o), cell: { userEnteredValue: { boolValue: false }, dataValidation: { condition: { type: 'BOOLEAN' }, strict: true } }, fields: 'userEnteredValue,dataValidation' } });
    } else if (o.op === 'dropdown') {
      out.push({ setDataValidation: { range: grid(sheetId, o), rule: { condition: { type: 'ONE_OF_LIST', values: o.values.map(v => ({ userEnteredValue: v })) }, strict: true, showCustomUi: true } } });
    } else if (o.op === 'dropdownRange') {
      out.push({ setDataValidation: { range: grid(sheetId, o), rule: { condition: { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: '=' + o.source }] }, strict: false, showCustomUi: true } } });
    } else if (o.op === 'dateRule') {
      out.push({ setDataValidation: { range: grid(sheetId, o), rule: { condition: { type: 'DATE_IS_VALID' }, strict: true, showCustomUi: true, inputMessage: o.help || 'The last day of the ad, like Dec 18.' } } });
    } else if (o.op === 'hideCols') {
      out.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: o.col - 1, endIndex: o.col - 1 + o.cols }, properties: { hiddenByUser: true }, fields: 'hiddenByUser' } });
    } else if (o.op === 'protect') {
      out.push({ addProtectedRange: { protectedRange: { range: grid(sheetId, o), description: o.note, warningOnly: true } } });
    } else if (o.op === 'condText' || o.op === 'condFormula') {
      const format = {};
      if (o.bg) format.backgroundColorStyle = { rgbColor: rgb(o.bg) };
      const tf = {};
      if (o.bold) tf.bold = true;
      if (o.color) tf.foregroundColorStyle = { rgbColor: rgb(o.color) };
      if (Object.keys(tf).length) format.textFormat = tf;
      const condition = o.op === 'condText' ? { type: 'TEXT_EQ', values: [{ userEnteredValue: o.text }] }
        : { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: o.formula }] };
      out.push({ addConditionalFormatRule: { rule: { ranges: [grid(sheetId, o)], booleanRule: { condition, format } }, index: 0 } });
    } else {
      throw new Error('Unknown layout step: ' + o.op);
    }
  });
  // Neighbouring columns of the same width become one request.
  const merged = [];
  out.forEach(r => {
    const u = r.updateDimensionProperties, prev = merged.length && merged[merged.length - 1].updateDimensionProperties;
    if (u && prev && u.fields === 'pixelSize' && prev.fields === 'pixelSize' && u.range.dimension === 'COLUMNS' && prev.range.dimension === 'COLUMNS' &&
      prev.range.endIndex === u.range.startIndex && prev.properties.pixelSize === u.properties.pixelSize) { prev.range.endIndex = u.range.endIndex; return; }
    merged.push(r);
  });
  return merged;
}

// --split prints { requests, values }: structure and formatting as API requests, and cell
// contents as plain rows (far shorter; they are entered as if typed, so "=..." is a formula).
const args = process.argv.slice(2);
const split = args.includes('--split');
const keys = args.filter(a => a !== '--split').length ? args.filter(a => a !== '--split') : ctx.TAB_ORDER;
const all = [], values = [];
keys.forEach(k => {
  requestsFor(k, ctx.TAB_ORDER.indexOf(k)).forEach(r => {
    if (split && r.updateCells) {
      const st = r.updateCells.start;
      values.push({ range: "'" + ctx.TAB[k] + "'!" + ctx.a1Col(st.columnIndex + 1) + (st.rowIndex + 1),
        values: r.updateCells.rows.map(row => row.values.map(c => { const v = c.userEnteredValue; return Object.values(v)[0]; })) });
    } else all.push(r);
  });
});
process.stdout.write(JSON.stringify(split ? { requests: all, values } : all));
