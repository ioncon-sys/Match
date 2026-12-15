// A small in-memory stand-in for the Google Apps Script services the project uses.
//
// Formatting calls are accepted and ignored; values, formulas, notes and validations are kept.
// The sheet's own formulas are not evaluated. Instead, recalc() fills the List and Staples
// formula columns from the JavaScript twin of those formulas (Match.js), which
// test/formulas.test.js checks against results recorded from the real Google Sheet.
// Like the real thing, a value written into a formula column blocks that column (#REF!).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function colToNum(c) { return c.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0); }
function numToCol(n) { let s = ''; while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; }
const blank = v => v === '' || v === null || v === undefined;

class Sheet {
  constructor(name, book) { this.name = name; this.book = book; this.cells = {}; this.maxRows = 1000; this.maxCols = 26; this.rules = []; }
  key(r, c) { return r + ',' + c; }
  cell(r, c) { return this.cells[this.key(r, c)] || (this.cells[this.key(r, c)] = { v: '', f: '' }); }
  peek(r, c) { return this.cells[this.key(r, c)] || { v: '', f: '' }; }
  getName() { return this.name; }
  getLastRow() { this.book.recalc(); let m = 0; for (const k in this.cells) { const c = this.cells[k]; if (!blank(c.v) || c.f) m = Math.max(m, +k.split(',')[0]); } return m; }
  getLastColumn() { let m = 0; for (const k in this.cells) { const c = this.cells[k]; if (!blank(c.v) || c.f) m = Math.max(m, +k.split(',')[1]); } return m; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxCols; }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = /^\$?([A-Z]+)\$?(\d*)(?::\$?([A-Z]+)\$?(\d*))?$/.exec(a);
      if (!m) throw new Error('fake getRange cannot read ' + a);
      const c1 = colToNum(m[1]), r1 = m[2] ? +m[2] : 1;
      const c2 = m[3] ? colToNum(m[3]) : c1;
      const r2 = m[4] ? +m[4] : (m[3] ? this.maxRows : r1);
      return range(this, r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    return range(this, a, b, c || 1, d || 1);
  }
  getDataRange() { return range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  shift(fn) {
    const next = {};
    for (const k in this.cells) { const [rr, cc] = k.split(',').map(Number); const to = fn(rr, cc); if (to) next[to[0] + ',' + to[1]] = this.cells[k]; }
    this.cells = next; this.book.dirty = true;
  }
  deleteRow(r) { this.deleteRows(r, 1); }
  deleteRows(r, n) {
    if (r + n - 1 > this.maxRows) throw new Error('deleteRows out of bounds on ' + this.name);
    this.shift((rr, cc) => rr >= r && rr < r + n ? null : [rr >= r + n ? rr - n : rr, cc]); this.maxRows -= n;
  }
  deleteColumns(c, n) { this.shift((rr, cc) => cc >= c && cc < c + n ? null : [rr, cc >= c + n ? cc - n : cc]); this.maxCols -= n; }
  insertRowsAfter(r, n) { this.shift((rr, cc) => [rr > r ? rr + n : rr, cc]); this.maxRows += n; }
  insertColumnsAfter(c, n) { this.shift((rr, cc) => [rr, cc > c ? cc + n : cc]); this.maxCols += n; }
  appendRow(vals) { const r = this.getLastRow() + 1; if (r > this.maxRows) this.maxRows = r; vals.forEach((v, i) => { this.cell(r, i + 1).v = v; }); this.book.dirty = true; }
  setConditionalFormatRules(rules) { this.rules = rules.slice(); }
  getConditionalFormatRules() { return this.rules.slice(); }
  setFrozenRows() {} setFrozenColumns() {} setHiddenGridlines() {} setColumnWidth() {} setRowHeight() {} hideColumns() {}
  // Text dump for checking by eye.
  dump(maxCols) {
    this.book.recalc();
    const out = [];
    let last = 0;
    for (const k in this.cells) { const c = this.cells[k]; if ((!blank(c.v) && c.v !== false) || c.f) last = Math.max(last, +k.split(',')[0]); }
    for (let r = 1; r <= last; r++) {
      const row = [];
      for (let c = 1; c <= (maxCols || this.getLastColumn()); c++) { const x = this.peek(r, c); row.push(r === 1 && x.f ? x.v : (x.f || x.v)); }
      out.push(row.map(v => v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).join(' | '));
    }
    return out.join('\n');
  }
}

function formulaLabel(f) {
  let m = /^=\{"([^"]*)";/.exec(f);
  if (m) return m[1];
  m = /HYPERLINK\("[^"]*","([^"]*)"\)/.exec(f);
  return m ? m[1] : '#formula';
}

function range(sh, r, c, nr, nc) {
  let proxy;
  if (r < 1 || c < 1 || r + nr - 1 > sh.maxRows || c + nc - 1 > sh.maxCols) {
    throw new Error(`range out of bounds on ${sh.name}: row ${r}, col ${c}, ${nr}x${nc} (sheet is ${sh.maxRows}x${sh.maxCols})`);
  }
  const each = fn => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) fn(sh.cell(r + i, c + j), i, j); sh.book.dirty = true; return proxy; };
  const put = (x, v) => {
    delete x.spill;
    if (typeof v === 'string' && v.charAt(0) === '=') { x.f = v; x.v = formulaLabel(v); return; }
    if (x.dv && x.dv.strictDate && !blank(v) && !(v instanceof sh.book.DateClass) && !(v instanceof Date)) {
      throw new Error(`${sh.name}!${numToCol(c)}: the cell only accepts a date, got ${JSON.stringify(v)}`);
    }
    // As in Google: text that looks like a date ("7-11", "1/2") is stored as a date, unless the cell is set to plain text.
    const m = typeof v === 'string' && x.fmt !== '@' ? /^(\d{1,2})[-\/](\d{1,2})$/.exec(v) : null;
    if (m && +m[1] <= 12 && +m[2] <= 31) v = new Date(new Date().getFullYear(), +m[1] - 1, +m[2], 12);
    x.v = v === null || v === undefined ? '' : v; x.f = '';
  };
  const read = pick => { sh.book.recalc(); return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => pick(sh.peek(r + i, c + j)))); };
  const api = {
    getValues: () => read(x => x.v),
    getDisplayValues: () => read(x => (x.v instanceof Date ? x.v.toISOString().slice(0, 10) : String(x.v))),
    getFormulas: () => read(x => x.f),
    getValue: () => read(x => x.v)[0][0],
    getDisplayValue: () => { const v = read(x => x.v)[0][0]; return v instanceof Date ? v.toISOString().slice(0, 10) : String(v); },
    getFormula: () => sh.peek(r, c).f,
    setValues: (vals) => {
      if (vals.length !== nr || vals.some(row => row.length !== nc)) throw new Error(`setValues size mismatch on ${sh.name}: range ${nr}x${nc}, data ${vals.length}x${vals[0] && vals[0].length}`);
      return each((x, i, j) => put(x, vals[i][j]));
    },
    setValue: (v) => each(x => put(x, v)),
    setFormula: (f) => each(x => put(x, f)),
    clearContent: () => each(x => { x.v = x.dv === 'checkbox' ? false : ''; x.f = ''; delete x.spill; }),
    insertCheckboxes: () => each(x => { x.dv = 'checkbox'; if (x.v !== true) x.v = false; }),
    getDataValidation: () => sh.peek(r, c).dv || null,
    setDataValidation: (dv) => each(x => { x.dv = dv; }),
    clearDataValidations: () => each(x => { delete x.dv; }),
    setNumberFormat: (f) => each(x => { x.fmt = f; }),
    setNote: (t) => each(x => { x.note = t; }),
    clearNote: () => each(x => { delete x.note; }),
    getNote: () => sh.peek(r, c).note || '',
    protect: () => { const p = { setDescription: () => p, setWarningOnly: () => p }; return p; },
    getSheet: () => sh, getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc,
    getLastRow: () => r + nr - 1, getLastColumn: () => c + nc - 1
  };
  // Any formatting method (setFontWeight, setBackground, ...): accept and chain. Anything else is a typo.
  proxy = new Proxy(api, { get: (t, p) => {
    if (p in t) return t[p];
    if (typeof p === 'string' && /^set(Font|Background|Wrap|Vertical|Horizontal|NumberFormat)/.test(p)) return () => proxy;
    throw new Error('fake Range has no method ' + String(p));
  } });
  return proxy;
}

class Spreadsheet {
  constructor() { this.sheets = {}; this.dirty = false; this.busy = false; this.g = null; this.DateClass = Date; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { return (this.sheets[n] = new Sheet(n, this)); }
  getRange(a1) { const m = /^'?([^'!]+)'?!(.+)$/.exec(a1); return this.sheets[m[1]].getRange(m[2]); }
  toast() {}
  setSpreadsheetTimeZone(tz) { this.timeZone = tz; }
  setSpreadsheetLocale(l) { this.locale = l; }
  setRecalculationInterval(i) { this.recalcEvery = i; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/FAKE'; }

  // Stand-in for the sheet's own formulas: fills formula columns from the JavaScript twin.
  recalc() {
    if (!this.dirty || this.busy || !this.g) return;
    const g = this.g, list = this.sheets[g.TAB.list], staples = this.sheets[g.TAB.staples], settings = this.sheets[g.TAB.settings];
    if (!list || !staples || !settings) return;
    this.busy = true;
    try {
      const s = g.readSettings_();
      const today = g.ymd(new Date());
      const ctx = { today, shopDay: g.nextShoppingDay(today, s.shoppingDays, s.oneOffDay), competitors: s.competitors };
      const day = ymdStr => (ymdStr ? new this.DateClass(ymdStr + 'T12:00:00-08:00') : '');
      const fill = (sh, formulas, rowFn) => {
        const cols = {};
        Object.keys(formulas).forEach(letter => {
          const c = colToNum(letter), head = sh.peek(1, c);
          const live = !!head.f;
          let blocked = 0;
          for (let r = 2; r <= sh.maxRows; r++) {
            const x = sh.cells[sh.key(r, c)];
            if (!x) continue;
            if (x.spill) { x.v = ''; delete x.spill; } else if (live && !blank(x.v)) blocked = blocked || r;
          }
          if (live) head.v = blocked ? '#REF!' : formulaLabel(head.f);
          cols[letter] = live && !blocked;
        });
        for (let r = 2; r <= sh.maxRows; r++) {
          const out = rowFn(r);
          if (!out) continue;
          Object.keys(out).forEach(letter => {
            if (!cols[letter] || blank(out[letter])) return;
            const x = sh.cell(r, colToNum(letter)); x.v = out[letter]; x.f = ''; x.spill = true;
          });
        }
      };
      const query = (item, product) => String(product || '').trim() ? String(product).split(' · ').join(' ').trim() : String(item).trim();
      const FL = g.FX_LIST, FS = g.FX_STAPLES, L = g.L, ST = g.ST;
      fill(list, g.listFormulas(), r => {
        const v = i => list.peek(r, i + 1).v;
        if (!String(v(L.item)).trim()) return null;
        const res = g.listRowResult({ item: v(L.item), qty: v(L.qty), bought: v(L.bought), ss: v(L.superstore), best: v(L.best),
          store: v(L.store), valid: v(L.valid), link: v(L.flyer) }, ctx);
        const q = query(v(L.item), v(L.product));
        const out = { [FL.searchFlyers]: g.flippWebSearchUrl(q, s.postal), [FL.searchSs]: g.superstoreWebSearchUrl(q),
          [FL.ends]: day(g.parseTypedDate(v(L.valid), today)) || (blank(v(L.valid)) ? '' : '?'), [FL.sv]: g.storeVerdict(v(L.store), s.competitors) };
        out[FL.status] = res.status; out[FL.savings] = res.savings; out[FL.flag] = res.flag; out[FL.why] = res.why;
        return out;
      });
      fill(staples, g.stapleFormulas(), r => {
        const v = i => staples.peek(r, i + 1).v;
        if (!String(v(ST.item)).trim()) return null;
        const res = g.stapleRowResult({ item: v(ST.item), target: v(ST.target), best: v(ST.best), store: v(ST.store), valid: v(ST.valid),
          link: v(ST.link), low: v(ST.low) }, ctx);
        return { [FS.searchFlyers]: g.flippWebSearchUrl(query(v(ST.item), v(ST.product)), s.postal), [FS.status]: res.status, [FS.alert]: res.alert,
          [FS.ends]: day(g.parseTypedDate(v(ST.valid), today)) || (blank(v(ST.valid)) ? '' : '?'), [FS.sv]: g.storeVerdict(v(ST.store), s.competitors) };
      });
      this.dirty = false;
    } finally { this.busy = false; }
  }
}

function makeEnv(fetchHandler) {
  const ss = new Spreadsheet();
  const props = {};
  const mails = [];
  const fetches = [];
  const triggers = [];
  // Switches a test can flip: a lock someone else holds, an email service that is failing.
  const state = { lockBusy: false, mailFails: false };
  const dvBuilder = () => {
    const d = {};
    const b = {
      requireValueInList: (list) => { d.list = list; return b; },
      requireValueInRange: (rg) => { d.range = rg; return b; },
      requireDate: () => { d.date = true; return b; },
      setAllowInvalid: (ok) => { d.allowInvalid = ok; return b; },
      setHelpText: () => b,
      build: () => { d.strictDate = !!d.date && d.allowInvalid === false; return d; }
    };
    return b;
  };
  const cfBuilder = (from) => {
    const d = Object.assign({}, from || {});
    d.getRanges = () => d.ranges;
    d.copy = () => cfBuilder(d);
    const b = {
      whenTextEqualTo: (t) => { d.text = t; return b; }, whenFormulaSatisfied: (f) => { d.formula = f; return b; },
      setBackground: (c) => { d.bg = c; return b; }, setFontColor: (c) => { d.color = c; return b; }, setBold: (x) => { d.bold = x; return b; },
      setRanges: (r) => { d.ranges = r; return b; }, build: () => d
    };
    return b;
  };
  const trigger = (fn) => { const t = { getHandlerFunction: () => fn }; const b = new Proxy({}, { get: (_, p) => (p === 'create' ? () => { triggers.push(t); return t; } : () => b) }); return b; };
  const env = {
    console,
    SpreadsheetApp: { flush: () => {}, getActive: () => ss, newDataValidation: dvBuilder, newConditionalFormatRule: () => cfBuilder(), getUi: () => ({}), RecalculationInterval: { HOUR: 'HOUR' } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    // As in Google: a web app has no document lock, so the add-on must use the script lock.
    LockService: { getDocumentLock: () => null, getScriptLock: () => ({ tryLock: () => !state.lockBusy, releaseLock: () => {} }) },
    HtmlService: { createHtmlOutput: (html) => { const o = { html, meta: {}, setTitle: (t) => { o.title = t; return o; }, addMetaTag: (k, v) => { o.meta[k] = v; return o; }, getContent: () => html }; return o; } },
    Utilities: {
      sleep: () => {},
      formatDate: (d, tz, fmt) => fmt === 'yyyy-MM-dd'
        ? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
        : fmt === 'H:m:s'
        ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d)
        : new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d)
    },
    UrlFetchApp: { fetch: (url, params) => { fetches.push({ url, params }); return fetchHandler(url, params); } },
    MailApp: { sendEmail: (to, subject, body, opts) => {
      if (state.mailFails) throw new Error('Service invoked too many times for one day: email.');
      mails.push({ to, subject, body, html: (opts && opts.htmlBody) || '' });
    } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => { triggers.splice(triggers.indexOf(t), 1); }, newTrigger: trigger }
  };
  const ctx = vm.createContext(env);
  const order = ['Util.js', 'Formulas.js', 'Layout.js'];
  const files = fs.readdirSync(path.join(__dirname, '..', 'src')).sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
  ss.g = ctx;
  ss.DateClass = vm.runInContext('Date', ctx);
  return { ctx, ss, props, mails, fetches, triggers, state };
}

function jsonResponse(obj, code) {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return { getResponseCode: () => code || 200, getContentText: () => text };
}

module.exports = { makeEnv, jsonResponse };
