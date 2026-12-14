// A small in-memory stand-in for the Google Apps Script services the project uses.
// Formatting calls are accepted and ignored; values, formulas and validations are kept.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function colToNum(c) { return c.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0); }

class Sheet {
  constructor(name) { this.name = name; this.cells = {}; this.maxRows = 1000; }
  key(r, c) { return r + ',' + c; }
  cell(r, c) { return this.cells[this.key(r, c)] || (this.cells[this.key(r, c)] = { v: '', f: '' }); }
  getName() { return this.name; }
  getLastRow() { let m = 0; for (const k in this.cells) { const c = this.cells[k]; if (c.v !== '' || c.f) m = Math.max(m, +k.split(',')[0]); } return m; }
  getLastColumn() { let m = 0; for (const k in this.cells) { const c = this.cells[k]; if (c.v !== '' || c.f) m = Math.max(m, +k.split(',')[1]); } return m; }
  getMaxRows() { return this.maxRows; }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/.exec(a);
      const c1 = colToNum(m[1]), r1 = m[2] ? +m[2] : 1;
      const c2 = m[3] ? colToNum(m[3]) : c1;
      const r2 = m[4] ? +m[4] : (m[3] && !m[4] ? Math.max(this.getLastRow(), r1) : r1);
      return range(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    return range(this, a, b, c || 1, d || 1);
  }
  getDataRange() { return range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  deleteRow(r) {
    const next = {};
    for (const k in this.cells) { const [rr, cc] = k.split(',').map(Number); if (rr === r) continue; next[(rr > r ? rr - 1 : rr) + ',' + cc] = this.cells[k]; }
    this.cells = next;
  }
  appendRow(vals) { const r = this.getLastRow() + 1; vals.forEach((v, i) => { this.cell(r, i + 1).v = v; }); }
  clear() { this.cells = {}; }
  setFrozenRows() {} setColumnWidth() {} setRowHeight() {} clearConditionalFormatRules() {}
  // Text dump for checking by eye.
  dump(maxCols) {
    const out = [];
    for (let r = 1; r <= this.getLastRow(); r++) {
      const row = [];
      for (let c = 1; c <= (maxCols || this.getLastColumn()); c++) { const x = this.cells[this.key(r, c)]; row.push(x ? (x.f || x.v) : ''); }
      out.push(row.map(v => v instanceof Date ? v.toISOString().slice(0, 16) : String(v)).join(' | '));
    }
    return out.join('\n');
  }
}

function range(sh, r, c, nr, nc) {
  let proxy;
  const api = {
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.cell(r + i, c + j).v)),
    getFormulas: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => sh.cell(r + i, c + j).f)),
    getValue: () => sh.cell(r, c).v,
    setValues: (vals) => {
      if (vals.length !== nr || vals.some(row => row.length !== nc)) throw new Error(`setValues size mismatch on ${sh.name}: range ${nr}x${nc}, data ${vals.length}x${vals[0] && vals[0].length}`);
      vals.forEach((row, i) => row.forEach((v, j) => { const x = sh.cell(r + i, c + j); x.v = v; x.f = ''; }));
      return proxy;
    },
    setValue: (v) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const x = sh.cell(r + i, c + j); x.v = v; x.f = ''; } return proxy; },
    setFormula: (f) => { const x = sh.cell(r, c); x.f = f; const m = /HYPERLINK\("[^"]*","([^"]*)"\)/.exec(f); x.v = m ? m[1] : '#formula'; return proxy; },
    clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const x = sh.cell(r + i, c + j); x.v = ''; x.f = ''; } return proxy; },
    insertCheckboxes: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { const x = sh.cell(r + i, c + j); x.dv = 'checkbox'; } return proxy; },
    getDataValidation: () => sh.cell(r, c).dv || null,
    setDataValidation: (dv) => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.cell(r + i, c + j).dv = dv; return proxy; },
    clearDataValidations: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) delete sh.cell(r + i, c + j).dv; return proxy; },
    getSheet: () => sh, getRow: () => r, getColumn: () => c, getNumRows: () => nr
  };
  // Any formatting method: accept and chain.
  proxy = new Proxy(api, { get: (t, p) => (p in t ? t[p] : () => proxy) });
  return proxy;
}

class Spreadsheet {
  constructor() { this.sheets = {}; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { return (this.sheets[n] = new Sheet(n)); }
  toast() {}
  getUrl() { return 'https://docs.google.com/spreadsheets/d/FAKE'; }
}

function makeEnv(fetchHandler) {
  const ss = new Spreadsheet();
  const props = {};
  const mails = [];
  const fetches = [];
  const dv = { requireValueInList: (list) => ({ setAllowInvalid: () => ({ build: () => ({ list }) }), build: () => ({ list }) }) };
  dv.setAllowInvalid = () => dv;
  const env = {
    console,
    SpreadsheetApp: { getActive: () => ss, newDataValidation: () => dv, getUi: () => ({}) },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Utilities: {
      sleep: () => {},
      formatDate: (d, tz, fmt) => fmt === 'yyyy-MM-dd'
        ? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
        : d.toISOString()
    },
    UrlFetchApp: { fetch: (url, params) => { fetches.push({ url, params }); return fetchHandler(url, params); } },
    MailApp: { sendEmail: (to, subject, body) => mails.push({ to, subject, body }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ScriptApp: { getProjectTriggers: () => [] }
  };
  const ctx = vm.createContext(env);
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'src')).sort()) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
  }
  return { ctx, ss, props, mails, fetches };
}

function jsonResponse(obj, code) {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return { getResponseCode: () => code || 200, getContentText: () => text };
}

module.exports = { makeEnv, jsonResponse };
