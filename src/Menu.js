/**
 * Menu (computer), tick-box buttons (phone), timers, trips, recipes and the
 * data-source check.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Price Match')
    .addItem('Run now', 'menuRunAll')
    .addItem('Add recipe ingredients (Recipe tab)', 'menuRecipe')
    .addItem('Record trip (ticked "Bought" items)', 'menuRecordTrip')
    .addSeparator()
    .addItem('Check data sources', 'checkDataSources')
    .addItem('Set Claude API key (for recipes)', 'setClaudeKey')
    .addItem('Set up Superstore price lookup (optional)', 'setupSuperstore')
    .addSeparator()
    .addItem('Set up add-on and timers', 'setup')
    .addToUi();
}

/** One-time setup: adds the add-on's tabs and timers, and switches on the phone tick-boxes. Safe to run again. */
function setup() {
  ensureTabs_();
  installTriggers_();
  toast_('Set up done. ' + runAll('setup'));
}

function installTriggers_() {
  var want = { dailyCheck: true, hourlyNewItems: true, onEditInstalled: true };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (want[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyCheck').timeBased().atHour(6).everyDays(1).inTimezone(TZ).create();
  ScriptApp.newTrigger('hourlyNewItems').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('onEditInstalled').forSpreadsheet(ss_()).onEdit().create();
}

function menuRunAll() { toast_(runAll('Run now')); }
function menuRecipe() { toast_(addRecipe_()); }
function menuRecordTrip() { toast_(recordTrip_()); }

function toast_(msg) {
  try { ss_().toast(String(msg), 'Price Match', 8); } catch (e) { /* no UI in timers */ }
}

/**
 * Daily 6 AM. Links only: a tidy-up, no web requests. Automatic: one request to see whether
 * the flyers changed, and a full refresh when they did, on a shopping-day morning, or weekly.
 */
function dailyCheck() {
  ensureTabs_();
  var settings = readSettings_();
  var props = PropertiesService.getScriptProperties();
  var today = ymd(new Date());
  var isShopDay = settings.shoppingDays.indexOf(dowOf(today)) >= 0 || settings.oneOffDay === today;
  if (!settings.auto) {
    // One locked step, so two people's timers can't both send the reminder.
    withLock_(function () { run_('daily tidy-up', false); sendFlyerReminder_(settings, today); });
    return;
  }
  var lastFull = Number(props.getProperty(PROP.lastFull) || 0);
  var weekOld = Date.now() - lastFull > 6.5 * 86400000;
  var changed = false;
  try {
    var flyers = flippFlyers_(new Net(2), settings);
    changed = flyers.signature !== props.getProperty(PROP.flyerSig);
    setStatus_('Daily flyer check', true, changed ? 'New flyers found, refreshing.' : 'No new flyers.');
  } catch (e) {
    setStatus_('Daily flyer check', false, e.message);
    notifyProblem_(e.message);
    setAddonMarker_('PROBLEM: ' + e.message);
    flushStatus_();
    return;
  }
  flushStatus_();
  if (changed || isShopDay || weekOld) runAll(changed ? 'new flyers' : isShopDay ? 'shopping-day refresh' : 'weekly refresh');
}

/** Hourly catch-up. Links only: a tidy-up. Automatic: only when a row has not been looked up yet. */
function hourlyNewItems() {
  if (!readSettings_().auto) { runNew('hourly tidy-up'); return; }
  var hasNew = rows_(TAB.list).some(function (r) { return String(r[L.item]).trim() && r[L.bought] !== true && !r[L.status]; });
  if (hasNew) runNew('new items (hourly)');
}

/** Tick-box buttons and edits. Installable trigger, so it can send email and reach the web. */
function onEditInstalled(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var name = sh.getName();
  var row = e.range.getRow(), col = e.range.getColumn();
  var ticked = e.value === 'TRUE' || e.value === true;

  if (name === TAB.checkout) {
    if (ticked && row === 5 && col === 2) { e.range.setValue(false); toast_(recordTrip_()); }
    return;
  }
  if (name === TAB.recipe) {
    if (ticked && row === 2 && col === 2) { e.range.setValue(false); toast_(addRecipe_()); }
    return;
  }
  if (name === TAB.settings) { runNew('settings changed'); return; }
  if (name === TAB.staples) { if (row >= 2 || e.range.getNumRows() > 1) runNew('staples edit'); return; }
  if (name !== TAB.list) return;
  // The memory update and the run that follows happen in one locked step. Otherwise a run
  // already in flight could save its older copy of the memory over this change.
  withLock_(function () { listEdited_(e.range); return run_('edit', true); });
}

/**
 * After an edit on the List (one cell or a pasted block): default the quantity to 1, and
 * keep the remembered product and Superstore price in step with what is now on each row.
 * An emptied Product or Superstore $ cell means "forget what you remembered".
 */
function listEdited_(range) {
  if (layoutProblem_()) return; // the run that follows reports it
  var sh = range.getSheet();
  var r1 = Math.max(2, range.getRow()), r2 = Math.min(range.getLastRow(), sh.getMaxRows(), r1 + 199);
  var c1 = range.getColumn(), c2 = range.getLastColumn();
  var covers = function (i) { return c1 <= i + 1 && c2 >= i + 1; };
  var memory = covers(L.product) || covers(L.superstore);
  if (r2 < r1 || !(covers(L.item) || memory)) return;
  var auto = readSettings_().auto;
  var vals = sh.getRange(r1, 1, r2 - r1 + 1, L.superstore + 1).getValues();
  var products = memory ? loadProducts_() : null, changed = false;
  vals.forEach(function (v, i) {
    var rowNum = r1 + i, key = itemKey(String(v[L.item]).trim());
    if (!key) return;
    if (covers(L.item) && !v[L.qty]) sh.getRange(rowNum, L.qty + 1).setValue(1);
    if (memory) {
      var p = products[key] || (products[key] = newProduct_(key));
      if (covers(L.product)) {
        var label = String(v[L.product] || '').trim();
        var c = (p.candidates || []).filter(function (x) { return x.label === label; })[0];
        if (c) applyCandidate_(p, c.c);
        else { p.chosen = label; p.name = label; p.brand = ''; p.code = ''; p.size = (parseSizes(label)[0] ? formatSize(parseSizes(label)[0]) : ''); }
        p.locked = !!label; // an emptied cell means "forget my choice"
      }
      if (covers(L.superstore)) {
        var typed = v[L.superstore];
        if (typeof typed === 'number' && typed > 0) { p.ssPrice = typed; p.ssChecked = new Date(); }
        else { p.ssPrice = ''; p.ssChecked = ''; } // emptied: forget the remembered price
        sh.getRange(rowNum, L.superstore + 1).clearNote();
      }
      changed = true;
    }
    if (auto) sh.getRange(rowNum, L.status + 1).setValue('');
  });
  if (changed) saveProducts_(products);
}

/* ---------- Savings tally (feature 6) ---------- */

/** Runs one at a time: a second tap waits, then finds nothing left to record. */
function recordTrip_() { return withLock_(recordTripLocked_); }

function recordTripLocked_() {
  ensureTabs_();
  var layout = layoutProblem_();
  if (layout) return layout;
  var sh = sheet_(TAB.list);
  var settings = readSettings_();
  var today = ymd(new Date());
  var bought = [], matched = 0, savings = 0;
  rows_(TAB.list).forEach(function (r, i) {
    if (!String(r[L.item]).trim() || r[L.bought] !== true) return;
    bought.push(i + 2);
    // What the row said before it was ticked. An ad that ended in the last week still counts:
    // it was live when you shopped.
    var ends = parseTypedDate(r[L.valid], today);
    var day = ends && ends < today && ends >= addDays(today, -7) ? ends : today;
    var res = listRowResult({ item: r[L.item], qty: r[L.qty], bought: false, ss: r[L.superstore], best: r[L.best],
      store: r[L.store], valid: r[L.valid], link: r[L.flyer] }, { today: day, shopDay: day, competitors: settings.competitors });
    if (res.status === 'Matched' || res.status === 'Shop early') {
      matched++;
      if (typeof res.savings === 'number') savings += res.savings;
    }
  });
  if (!bought.length) return 'Tick "Bought" on the List for what you bought, then record the trip.';
  savings = Math.round(savings * 100) / 100;
  var now = new Date();
  sheet_(TAB.trips).appendRow([now, bought.length, matched, savings, now.getFullYear()]);
  // Bought rows leave the List (staples stay on the Staples tab); the same number of blank rows go on the end.
  bought.sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
  addRows_('list', bought.length);
  return 'Trip saved: ' + bought.length + ' item' + (bought.length === 1 ? '' : 's') + ', $' + savings.toFixed(2) + ' saved with Ad Match.';
}

/* ---------- Recipe to list (feature 7) ---------- */

var RECIPE_EMPTY = '(paste here)', RECIPE_BUSY = '(reading the recipe...)';

/**
 * Three steps. Take the pasted text (locked, so a second tap finds nothing to take), ask
 * Claude with the sheet unlocked (that can take a while), then add the items (locked).
 */
function addRecipe_() {
  var sh = sheet_(TAB.recipe);
  var text = withLock_(function () {
    var t = String(sh.getRange('A4').getValue()).trim();
    if (!t || t === RECIPE_EMPTY || t === RECIPE_BUSY) return '';
    sh.getRange('A4').setValue(RECIPE_BUSY);
    return 'recipe:' + t;
  });
  if (text.indexOf('recipe:') !== 0) return text || 'Paste a recipe in the box on the Recipe tab first.';
  text = text.slice(7);
  var items;
  try {
    items = claudeRecipe_(text);
  } catch (e) {
    sh.getRange('A4').setValue(text); // put the recipe back so it isn't lost
    sh.getRange('A7').setValue('Problem: ' + e.message);
    return 'Recipe not added: ' + e.message;
  }
  var done = withLock_(function () {
    ensureTabs_();
    var layout = layoutProblem_();
    if (layout) return layout;
    var open = rows_(TAB.list).filter(function (r) { return String(r[L.item]).trim() && r[L.bought] !== true; })
      .map(function (r) { return itemKey(r[L.item]); });
    var pick = recipeItemsToAdd(items, open, readSettings_().alwaysHave);
    if (pick.add.length) {
      // Into free rows only, so nothing already on the list is written over.
      var list = sheet_(TAB.list), free = emptyRows_('list', pick.add.length);
      pick.add.forEach(function (x, i) { list.getRange(free[i], 1, 1, 2).setValues([[x.item, x.qty]]); });
    }
    sh.getRange('A7').setValue('Added: ' + (pick.add.map(function (x) { return x.item; }).join(', ') || 'nothing new') +
      (pick.skipped.length ? '\nSkipped: ' + pick.skipped.join(', ') : ''));
    sh.getRange('A4').setValue(RECIPE_EMPTY);
    if (pick.add.length) run_('recipe', true);
    return pick.add.length + ' ingredient(s) added to the List.';
  });
  if (!/added to the List/.test(done)) sh.getRange('A4').setValue(text); // busy or blocked: keep the recipe for another try
  return done;
}

/* ---------- Keys and optional Superstore lookup ---------- */

function setClaudeKey() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Claude API key', 'Paste your key from console.anthropic.com (starts with sk-ant-). It is stored in this script\'s private settings, not in the sheet.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var key = r.getResponseText().trim();
  if (!/^sk-ant-/.test(key)) { ui.alert('That does not look like a Claude API key. Nothing saved.'); return; }
  PropertiesService.getScriptProperties().setProperty('ANTHROPIC_API_KEY', key);
  ui.alert('Saved.');
}

function setupSuperstore() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var r1 = ui.prompt('Superstore lookup (optional, advanced)',
    'Search address of Superstore\'s product API. Leave blank to keep it off.\nCurrent: ' + (props.getProperty('SS_SEARCH_URL') || 'off'),
    ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  var url = r1.getResponseText().trim();
  if (!url) { props.deleteProperty('SS_SEARCH_URL'); props.deleteProperty('SS_API_KEY'); ui.alert('Superstore lookup is off.'); return; }
  var r2 = ui.prompt('Superstore lookup', 'Site key the Superstore website sends with its searches:', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  props.setProperty('SS_SEARCH_URL', url);
  props.setProperty('SS_API_KEY', r2.getResponseText().trim());
  ui.alert('Saved. Also fill "Superstore store ID" on the Settings tab, then run Check data sources.');
}

/**
 * Check data sources: one test request each, results on the Status tab.
 * Run this first after setup, and whenever something says "Source down".
 */
function checkDataSources() {
  ensureTabs_();
  var settings = readSettings_();
  var net = new Net(5);
  var report = [];
  if (!settings.auto) {
    setStatus_('Flyer lookup', true, 'Links only: the sheet makes no requests to Flipp.');
    report.push('Flyer lookup: links only');
  }
  if (settings.auto) try {
    var f = flippFlyers_(net, settings);
    var stores = f.flyers.map(function (x) { return x.store; }).filter(function (s, i, a) { return a.indexOf(s) === i; });
    setStatus_('Check: Flipp flyers', true, f.flyers.length + ' grocery flyers: ' + stores.join(', '));
    report.push('Flipp flyers OK (' + f.flyers.length + ')');
    var unknown = stores.filter(function (s) { return storeAllowed(s, settings.competitors) === 'unknown' && !isSuperstore(s); });
    if (unknown.length) setStatus_('Check: stores not in Settings', false, 'Add these to the competitor list if Superstore matches them: ' + unknown.join(', '));
  } catch (e) {
    setStatus_('Check: Flipp flyers', false, e.message); report.push('Flipp flyers FAILED');
  }
  if (settings.auto) try {
    var raw = net.json('Flipp', flippSearchUrl('milk', settings.postal));
    var items = parseFlippSearch(raw, settings.linkTemplate);
    var sample = raw.items && raw.items[0] ? Object.keys(raw.items[0]).sort().join(', ') : 'no items';
    setStatus_('Check: Flipp search', items.length > 0, items.length + ' results for "milk". Fields seen: ' + sample +
      (items[0] ? '. Example link: ' + items[0].url : ''));
    report.push('Flipp search ' + (items.length ? 'OK' : 'returned nothing'));
  } catch (e) {
    setStatus_('Check: Flipp search', false, e.message); report.push('Flipp search FAILED');
  }
  var cfg = superstoreConfig_(settings);
  if (cfg.on) {
    try {
      var c = superstoreSearch_(net, cfg, 'milk');
      setStatus_('Check: Superstore lookup', c.length > 0, c.length + ' products for "milk"' + (c[0] ? ', e.g. ' + candidateLabel(c[0]) : ''));
      report.push('Superstore ' + (c.length ? 'OK' : 'returned nothing'));
    } catch (e) {
      setStatus_('Check: Superstore lookup', false, e.message); report.push('Superstore FAILED');
    }
  } else {
    setStatus_('Check: Superstore lookup', true, 'Off (optional).');
  }
  var key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  setStatus_('Check: Claude API key', true, key ? 'Saved.' : 'Not set yet. Only needed for recipes.');
  flushStatus_();
  toast_(report.join(' · ') + '. Details on the Status tab.');
}
