/**
 * Reading and writing the sheet. The layout itself (tabs, headings, formulas) is described
 * in Layout.js and Formulas.js; this file applies it and reads settings and rows.
 */

function ss_() { return SpreadsheetApp.getActive(); }

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('Tab "' + name + '" is missing. Run Price Match > Set up sheet.');
  return sh;
}

/** One layout step that touches cells (see layoutOps in Layout.js). Returns a colour rule or null. */
function applyCellOp_(ss, sh, o) {
  if (o.op === 'width') { sh.setColumnWidth(o.col, o.px); return null; }
  if (o.op === 'rowHeight') { sh.setRowHeight(o.row, o.px); return null; }
  if (o.op === 'hideCols') { sh.hideColumns(o.col, o.cols); return null; }
  var rows = o.rows || (o.values ? o.values.length : 1), cols = o.cols || (o.values ? o.values[0].length : 1);
  var rg = sh.getRange(o.row, o.col, rows, cols);
  if (o.op === 'values') rg.setValues(o.values);
  else if (o.op === 'checkbox') rg.insertCheckboxes();
  else if (o.op === 'dropdown') rg.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(o.values, true).setAllowInvalid(false).build());
  else if (o.op === 'dropdownRange') rg.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInRange(ss.getRange(o.source), true).setAllowInvalid(true).build());
  else if (o.op === 'dateRule') rg.setDataValidation(SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(false).setHelpText(o.help || 'The last day of the ad, like Dec 18.').build());
  else if (o.op === 'protect') rg.protect().setDescription(o.note).setWarningOnly(true);
  else if (o.op === 'condText' || o.op === 'condFormula') {
    var b = SpreadsheetApp.newConditionalFormatRule();
    b = o.op === 'condText' ? b.whenTextEqualTo(o.text) : b.whenFormulaSatisfied(o.formula);
    if (o.bg) b = b.setBackground(o.bg);
    if (o.color) b = b.setFontColor(o.color);
    if (o.bold) b = b.setBold(true);
    return b.setRanges([rg]).build();
  } else if (o.op === 'format') {
    if (o.bold !== undefined) rg.setFontWeight(o.bold ? 'bold' : 'normal');
    if (o.italic) rg.setFontStyle('italic');
    if (o.size) rg.setFontSize(o.size);
    if (o.color) rg.setFontColor(o.color);
    if (o.bg) rg.setBackground(o.bg);
    if (o.wrap) rg.setWrap(true);
    if (o.valign) rg.setVerticalAlignment(o.valign);
    if (o.align) rg.setHorizontalAlignment(o.align);
    if (o.numberFormat) rg.setNumberFormat(o.numberFormat);
  }
  return null;
}

/** Build one tab from its layout steps. */
function applyOps_(ss, ops, index) {
  var sh = null, rules = [];
  ops.forEach(function (o) {
    if (o.op === 'tab') {
      sh = index === undefined ? ss.insertSheet(o.tab) : ss.insertSheet(o.tab, index);
      var mr = sh.getMaxRows(), mc = sh.getMaxColumns();
      if (mr > o.rows) sh.deleteRows(o.rows + 1, mr - o.rows); else if (mr < o.rows) sh.insertRowsAfter(mr, o.rows - mr);
      if (mc > o.cols) sh.deleteColumns(o.cols + 1, mc - o.cols); else if (mc < o.cols) sh.insertColumnsAfter(mc, o.cols - mc);
      if (o.frozen) sh.setFrozenRows(o.frozen);
      if (o.frozenCols) sh.setFrozenColumns(o.frozenCols);
      if (o.hideGrid) sh.setHiddenGridlines(true);
      return;
    }
    var rule = applyCellOp_(ss, sh, o);
    if (rule) rules.unshift(rule);
  });
  if (sh && rules.length) sh.setConditionalFormatRules(rules);
}

/**
 * Create any missing tabs, each in its usual place. Never deletes or rebuilds a tab that exists.
 * Settings is built first because dropdowns on other tabs point at it.
 * A brand-new sheet is also set to Vancouver time (the formulas' "today" depends on it),
 * Canadian date reading ("Dec 18"), and hourly recalculation so ads expire on time.
 */
function ensureTabs_() {
  var ss = ss_();
  var fresh = !ss.getSheetByName(TAB.settings) && !ss.getSheetByName(TAB.list);
  ['settings'].concat(TAB_ORDER).forEach(function (key) {
    if (ss.getSheetByName(TAB[key])) return;
    var before = TAB_ORDER.slice(0, TAB_ORDER.indexOf(key)).filter(function (k) { return ss.getSheetByName(TAB[k]); }).length;
    applyOps_(ss, layoutOps(key), before);
  });
  if (fresh) {
    ss.setSpreadsheetTimeZone(TZ);
    ss.setSpreadsheetLocale('en_CA');
    ss.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.HOUR);
  }
}

/**
 * Add blank rows at the bottom of the List or Staples tab, with the same tick-boxes,
 * dropdowns and number formats as the rest (used after bought rows are removed).
 */
function addRows_(tabKey, n) {
  if (n < 1) return;
  var sh = sheet_(TAB[tabKey]);
  var first = sh.getMaxRows() + 1;
  sh.insertRowsAfter(sh.getMaxRows(), n);
  layoutOps(tabKey).forEach(function (o) {
    if (o.row !== 2 || ['checkbox', 'dropdownRange', 'dateRule', 'format'].indexOf(o.op) < 0) return;
    var copy = {};
    Object.keys(o).forEach(function (k) { copy[k] = o[k]; });
    copy.row = first; copy.rows = n;
    applyCellOp_(ss_(), sh, copy);
  });
  // Colour rules that reached the old last row are stretched over the new rows.
  // Rules are kept as they are otherwise, including any a person added by hand.
  var oldLast = first - 1, last = sh.getMaxRows(), touched = false;
  var rules = sh.getConditionalFormatRules().map(function (rule) {
    var grew = false;
    var ranges = rule.getRanges().map(function (rg) {
      if (rg.getLastRow() !== oldLast) return rg;
      grew = true;
      return sh.getRange(rg.getRow(), rg.getColumn(), last - rg.getRow() + 1, rg.getNumColumns());
    });
    if (!grew) return rule;
    touched = true;
    return rule.copy().setRanges(ranges).build();
  });
  if (touched) sh.setConditionalFormatRules(rules);
}

/** Columns people type in, per tab. A row is free only when all of these are blank. */
function typedCols_(tabKey) {
  return tabKey === 'list' ? [L.item, L.product, L.superstore, L.best, L.store, L.valid, L.flyer]
    : [ST.item, ST.target, ST.product, ST.best, ST.store, ST.valid, ST.link];
}

/**
 * The first `count` free rows on the List or Staples tab (adds rows if the tab is full).
 * A row whose name was cleared but which still holds a price or a deal is not free:
 * a new item put there would inherit the old item's numbers.
 */
function emptyRows_(tabKey, count) {
  var sh = sheet_(TAB[tabKey]), cols = typedCols_(tabKey);
  var find = function () {
    var n = sh.getMaxRows() - 1, out = [];
    var vals = n > 0 ? sh.getRange(2, 1, n, Math.max.apply(null, cols) + 1).getValues() : [];
    for (var i = 0; i < vals.length && out.length < count; i++) {
      if (cols.every(function (c) { return String(vals[i][c]).trim() === ''; })) out.push(i + 2);
    }
    return out;
  };
  var rows = find();
  if (rows.length < count) { addRows_(tabKey, Math.max(50, count - rows.length)); rows = find(); }
  return rows;
}

/** Make sure a tab has at least `lastRow` rows before writing down to it. */
function ensureRows_(sh, lastRow) {
  var short = lastRow - sh.getMaxRows();
  if (short > 0) sh.insertRowsAfter(sh.getMaxRows(), short);
}

/**
 * Are the List and Staples columns still where the add-on expects them? The add-on writes
 * by column position, so after a column is added, deleted or moved it must not write at all.
 * Returns '' when all is well, else a sentence saying what is wrong.
 */
function layoutProblem_() {
  var check = function (tabName, headers) {
    var sh = ss_().getSheetByName(tabName);
    if (!sh) return '';
    if (sh.getMaxColumns() < headers.length) return 'The ' + tabName + ' tab is missing columns (it should end with "' + headers[headers.length - 1] + '").';
    // A known heading sitting in the wrong column means columns were added, deleted or moved.
    // (A heading that was typed over or shows an error is a different thing, and is repaired.)
    var shown = sh.getRange(1, 1, 1, sh.getMaxColumns()).getDisplayValues()[0];
    for (var j = 0; j < shown.length; j++) {
      var at = headers.indexOf(String(shown[j]).trim());
      if (at >= 0 && at !== j) {
        return 'The ' + tabName + ' tab\'s columns have moved: "' + headers[at] + '" should be in column ' + a1Col(at + 1) +
          ' but is in column ' + a1Col(j + 1) + '.';
      }
    }
    return '';
  };
  var msg = check(TAB.list, LIST_HEADERS) || check(TAB.staples, STAPLE_HEADERS);
  return msg ? msg + ' Undo the column change (Edit > Undo, or File > Version history). The add-on has stopped so it can\'t write into the wrong column.' : '';
}

/**
 * Who fills in Status, Savings, Flag and Why on the List.
 * Links only: the sheet's own formulas. Automatic: the script, so those four headings
 * become plain text. Everything else that is a formula stays a formula in both modes.
 * Also repairs: a heading formula someone replaced or changed is put back, and anything typed
 * into a formula column (which blocks the whole column) is cleared.
 * Only call after layoutProblem_() says the columns are in place.
 */
function syncEngine_(auto) {
  var scripted = {};
  [L.status, L.savings, L.flag, L.why].forEach(function (i) { scripted[a1Col(i + 1)] = LIST_HEADERS[i]; });
  var repaired = [];
  var fix = function (tabName, formulas, plain) {
    var sh = sheet_(tabName), n = sh.getMaxRows() - 1, width = sh.getMaxColumns();
    var head = sh.getRange(1, 1, 1, width);
    var has = head.getFormulas()[0], shown = head.getDisplayValues()[0];
    // Same formula? Spacing and capitals are ignored, in case Sheets tidies the text it hands back.
    var same = function (a, b) { return String(a).replace(/\s+/g, '').toLowerCase() === String(b).replace(/\s+/g, '').toLowerCase(); };
    Object.keys(formulas).forEach(function (letter) {
      var i = sh.getRange(letter + '1').getColumn() - 1;
      var below = n > 0 ? sh.getRange(2, i + 1, n, 1) : null;
      if (plain[letter]) {
        if (has[i]) sh.getRange(1, i + 1).setValue(plain[letter]);
        return;
      }
      if (!has[i]) {
        if (below) below.clearContent();
        sh.getRange(1, i + 1).setFormula(formulas[letter]);
        repaired.push(tabName + ' column ' + letter);
      } else if (/^#REF/.test(String(shown[i])) && below) {
        below.clearContent();
        if (!same(has[i], formulas[letter])) sh.getRange(1, i + 1).setFormula(formulas[letter]);
        repaired.push(tabName + ' column ' + letter);
      } else if (!same(has[i], formulas[letter])) {
        // An edited or older formula (for example its range slid down a row): put the right one back.
        sh.getRange(1, i + 1).setFormula(formulas[letter]);
        repaired.push(tabName + ' column ' + letter + ' (formula)');
      }
    });
  };
  fix(TAB.list, listFormulas(), auto ? scripted : {});
  fix(TAB.staples, stapleFormulas(), {});
  return repaired;
}

/** 'YYYY-MM-DD' -> a date the sheet shows as that day (noon, so time zones can't shift it). */
function dateFromYmd_(s) {
  var p = String(s).split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2], 12);
}

/**
 * 'YYYY-MM-DD' as the very start of that day in Vancouver: a date with no time of day, the
 * same as a date typed into a cell. For settings the sheet compares as whole days.
 */
function dayStart_(s) {
  var d = dateFromYmd_(s);
  for (var pass = 0; pass < 2; pass++) {
    var p = Utilities.formatDate(d, TZ, 'H:m:s').split(':').map(Number);
    var secs = (p[0] * 60 + p[1]) * 60 + p[2];
    if (secs > 43200) secs -= 86400; // landed late on the evening before (a clock-change day): go forward
    d = new Date(d.getTime() - secs * 1000);
  }
  return d;
}

/** The "Add-on script" line on Settings: shows the add-on is installed, or that something is wrong. */
function setAddonMarker_(text) {
  var sh = sheet_(TAB.settings);
  var keys = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues();
  for (var i = 0; i < keys.length; i++) {
    if (String(keys[i][0]).trim() === 'Add-on script') { sh.getRange(i + 1, 2).setValue(text); return; }
  }
}

/** Settings tab -> object. */
function readSettings_() {
  var values = sheet_(TAB.settings).getDataRange().getValues();
  var s = { competitors: [] }, inComp = false;
  values.forEach(function (row) {
    var k = String(row[0] || '').trim();
    if (!k) return;
    if (/^Competitor/.test(k)) { inComp = true; return; }
    if (inComp) {
      if (/^Add other stores/.test(k)) return;
      s.competitors.push({ name: k, match: /^y/i.test(String(row[1])), confirmed: row[2] === true });
    } else {
      s[k] = row[1];
    }
  });
  var yes = function (v) { return /^y/i.test(String(v)); };
  return {
    postal: String(s['Postal code'] || 'V5M 2E9'),
    storeId: String(s['Superstore store ID'] || ''),
    shoppingDays: parseShoppingDays(s['Shopping days']),
    oneOffDay: isDate_(s['One-off shopping date']) ? ymd(s['One-off shopping date']) : '',
    reminderDays: parseShoppingDays(s['Weekly reminder day']),
    auto: /^auto/i.test(String(s['Flyer lookup'] || '')),
    alertEmails: String(s['Alert emails'] || ''),
    allowMultiBuy: yes(s['Count multi-buy prices (2 for $5)']),
    allowPerWeight: yes(s['Count per-lb / per-kg prices']),
    goodPercentile: Number(s['Good price = in lowest % of what we\'ve seen']) || 20,
    alwaysHave: String(s['Always have (skipped from recipes)'] || ''),
    linkTemplate: String(s['Flipp item link pattern'] || 'https://flipp.com/en-ca/item/{id}'),
    maxRequests: Number(s['Max web requests per run']) || 150,
    competitors: s.competitors
  };
}

/** Rows of a tab as arrays (without header). */
function rows_(name) {
  var sh = sheet_(name);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, sh.getLastColumn()).getValues();
}

/**
 * The Status tab: one row per check, replaced each time. Rows are held in memory during
 * a run and written in one go by flushStatus_ (far fewer calls to the sheet).
 */
var STATUS_ROWS_ = null;

function statusRows_() {
  if (STATUS_ROWS_) return STATUS_ROWS_;
  var sh = sheet_(TAB.status);
  var n = sh.getLastRow() - 1;
  STATUS_ROWS_ = (n > 0 ? sh.getRange(2, 1, n, 4).getValues() : []).filter(function (r) { return r[0] !== ''; });
  return STATUS_ROWS_;
}

function setStatus_(check, ok, details) {
  var rows = statusRows_();
  var row = [check, ok ? 'OK' : 'PROBLEM', new Date(), details || ''];
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === check) { rows[i] = row; return; }
  rows.push(row);
}

function getStatus_(check) {
  var rows = statusRows_();
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === check) return { ok: rows[i][1] === 'OK', when: rows[i][2], details: rows[i][3] };
  return null;
}

/** Write the Status rows back to the tab. Called at the end of anything that set a status. */
function flushStatus_() {
  if (!STATUS_ROWS_) return;
  var rows = STATUS_ROWS_;
  STATUS_ROWS_ = null;
  if (!rows.length) return;
  var sh = sheet_(TAB.status);
  ensureRows_(sh, rows.length + 1);
  sh.getRange(2, 1, rows.length, 4).setValues(rows);
}
