/**
 * Menu (computer), tick-box buttons (phone), timers, trips, recipes and the
 * data-source check.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Price Match')
    .addItem('Run now (all items)', 'menuRunAll')
    .addItem('Check new items only', 'menuRunNew')
    .addSeparator()
    .addItem('Add recipe ingredients (Recipe tab)', 'menuRecipe')
    .addItem('Record trip (ticked "Bought" items)', 'menuRecordTrip')
    .addSeparator()
    .addItem('Check data sources', 'checkDataSources')
    .addItem('Set Claude API key (for recipes)', 'setClaudeKey')
    .addItem('Set up Superstore price lookup (optional)', 'setupSuperstore')
    .addSeparator()
    .addItem('Set up sheet and timers', 'setup')
    .addToUi();
}

/** One-time setup: tabs, timers and the phone tick-box handler. Safe to run again. */
function setup() {
  ensureTabs_();
  installTriggers_();
  buildCheckout_(readSettings_(), { shopDay: nextShoppingDay(ymd(new Date()), readSettings_().shoppingDays) }, []);
  toast_('Set up done. Add items on the List tab, then Run now.');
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
function menuRunNew() { toast_(runNew('Check new items')); }
function menuRecipe() { toast_(addRecipe_()); }
function menuRecordTrip() { toast_(recordTrip_()); }

function toast_(msg) {
  try { ss_().toast(String(msg), 'Price Match', 8); } catch (e) { /* no UI in timers */ }
}

/**
 * Daily 6 AM: one request to see whether the flyers changed. Full refresh when
 * they did, on a shopping-day morning, or if a week has passed.
 */
function dailyCheck() {
  ensureTabs_();
  var settings = readSettings_();
  var props = PropertiesService.getScriptProperties();
  var today = ymd(new Date());
  var isShopDay = settings.shoppingDays.indexOf(dowOf(today)) >= 0;
  if (!settings.auto) { runAll('daily refresh'); return; } // no web requests; just expires old ads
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
    buildCheckout_(settings, { shopDay: nextShoppingDay(today, settings.shoppingDays) }, [e.message]);
    return;
  }
  if (changed || isShopDay || weekOld) runAll(changed ? 'new flyers' : isShopDay ? 'shopping-day refresh' : 'weekly refresh');
}

/** Hourly: check items added since the last run. No web requests when nothing is new. */
function hourlyNewItems() {
  var hasNew = rows_(TAB.list).some(function (r) { return String(r[L.item]).trim() && r[L.bought] !== true && !r[L.status]; });
  if (hasNew) runNew('new items (hourly)');
}

/** Tick-box buttons and List edits. Installable trigger, so it can reach the web. */
function onEditInstalled(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  var name = sh.getName();
  var row = e.range.getRow(), col = e.range.getColumn();
  var ticked = e.value === 'TRUE' || e.value === true;

  if (name === TAB.checkout && ticked && row === 3 && col === 2) {
    e.range.setValue(false); toast_('Refreshing prices...'); toast_(runAll('Refresh (phone)')); return;
  }
  if (name === TAB.checkout && ticked && row === 3 && col === 5) {
    e.range.setValue(false); toast_(recordTrip_()); return;
  }
  if (name === TAB.recipe && ticked && row === 2 && col === 2) {
    e.range.setValue(false); toast_(addRecipe_()); return;
  }
  if (name !== TAB.list || row < 2 || e.range.getNumRows() > 1) return;

  var item = String(sh.getRange(row, L.item + 1).getValue()).trim();
  var key = itemKey(item);
  if (!key) return;

  if (col === L.product + 1) {
    // Someone chose a product from the dropdown: remember it for this item.
    var products = loadProducts_();
    var p = products[key] || (products[key] = newProduct_(key));
    var label = String(e.value || '');
    var c = (p.candidates || []).filter(function (x) { return x.label === label; })[0];
    if (c) applyCandidate_(p, c.c);
    else { p.chosen = label; p.name = label; p.brand = ''; p.size = (parseSizes(label)[0] ? formatSize(parseSizes(label)[0]) : ''); }
    p.locked = true;
    saveProducts_(products);
    sh.getRange(row, L.status + 1).setValue('');
    runNew('product chosen');
  } else if (col === L.superstore + 1 && typeof e.range.getValue() === 'number') {
    // A typed Superstore shelf price.
    var prods = loadProducts_();
    var pp = prods[key] || (prods[key] = newProduct_(key));
    pp.ssPrice = e.range.getValue();
    pp.ssChecked = 'typed';
    saveProducts_(prods);
    sh.getRange(row, L.status + 1).setValue('');
    runNew('Superstore price typed');
  } else if (col === L.item + 1) {
    sh.getRange(row, L.status + 1).setValue('');
    if (!sh.getRange(row, L.qty + 1).getValue()) sh.getRange(row, L.qty + 1).setValue(1);
    runNew('item added');
  } else if (col === L.staple + 1 && ticked) {
    syncStaplesFromList_();
  } else if ([L.best, L.store, L.valid, L.flyer, L.qty].indexOf(col - 1) >= 0 && !readSettings_().auto) {
    runAll('deal typed');
  }
}

/* ---------- Savings tally (feature 6) ---------- */

function recordTrip_() {
  var sh = sheet_(TAB.list);
  var data = rows_(TAB.list);
  var bought = [];
  data.forEach(function (r, i) { if (String(r[L.item]).trim() && r[L.bought] === true) bought.push({ r: r, row: i + 2 }); });
  if (!bought.length) return 'Tick "Bought" on the List for what you bought, then record the trip.';
  var matched = bought.filter(function (b) { return b.r[L.status] === 'Matched' || b.r[L.status] === 'Shop early'; });
  var savings = matched.reduce(function (s, b) { return s + (typeof b.r[L.savings] === 'number' ? b.r[L.savings] : 0); }, 0);
  var now = new Date();
  sheet_(TAB.trips).appendRow([now, bought.length, matched.length, Math.round(savings * 100) / 100, now.getFullYear()]);
  // Bought rows leave the List (staples stay on the Staples tab).
  bought.map(function (b) { return b.row; }).sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
  buildCheckout_(readSettings_(), { shopDay: nextShoppingDay(ymd(now), readSettings_().shoppingDays) }, []);
  return 'Trip saved: ' + bought.length + ' items, $' + savings.toFixed(2) + ' saved with Ad Match.';
}

/* ---------- Recipe to list (feature 7) ---------- */

function addRecipe_() {
  var sh = sheet_(TAB.recipe);
  var text = String(sh.getRange('A4').getValue()).trim();
  if (!text || text === '(paste here)') return 'Paste a recipe in the box on the Recipe tab first.';
  var items;
  try {
    items = claudeRecipe_(text);
  } catch (e) {
    sh.getRange('A7').setValue('Problem: ' + e.message);
    return 'Recipe not added: ' + e.message;
  }
  var open = rows_(TAB.list).filter(function (r) { return String(r[L.item]).trim() && r[L.bought] !== true; })
    .map(function (r) { return itemKey(r[L.item]); });
  var pick = recipeItemsToAdd(items, open, readSettings_().alwaysHave);
  if (pick.add.length) {
    var list = sheet_(TAB.list);
    var start = firstEmptyListRow_();
    list.getRange(start, 1, pick.add.length, 2).setValues(pick.add.map(function (x) { return [x.item, x.qty]; }));
  }
  sh.getRange('A7').setValue('Added: ' + (pick.add.map(function (x) { return x.item; }).join(', ') || 'nothing new') +
    (pick.skipped.length ? '\nSkipped: ' + pick.skipped.join(', ') : ''));
  sh.getRange('A4').setValue('(paste here)');
  if (pick.add.length) runNew('recipe');
  return pick.add.length + ' ingredient(s) added to the List.';
}

function firstEmptyListRow_() {
  var vals = sheet_(TAB.list).getRange('A2:A').getValues();
  for (var i = 0; i < vals.length; i++) if (!String(vals[i][0]).trim()) return i + 2;
  return vals.length + 2;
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
  toast_(report.join(' · ') + '. Details on the Status tab.');
}
