/**
 * Sheet formulas. In "Links only" mode these do the rule checking live in the sheet,
 * so it works without the script: Status, the search links, Savings, Flag, Why and the
 * whole Checkout tab update as people type.
 *
 * Each computed column is one formula in its header cell (row 1) that fills the column.
 * The same rules exist in plain JavaScript in Match.js (evaluateTypedDeal); the tests
 * check the two agree against results recorded from a real Google Sheet.
 */

var FX_ROWS = 2; // first data row

function fxSetting(name) { return 'VLOOKUP("' + name + '",Settings!$A:$B,2,FALSE)'; }
var FX_SHOP = 'IFERROR(' + fxSetting('Next shopping day') + ',TODAY())';

/** Store names for comparing: lower case, "&" -> "and", letters and digits only (storeKey in Match.js). */
function fxNorm(x) {
  return 'REGEXREPLACE(REGEXREPLACE(SUBSTITUTE(LOWER(' + x + '&""),"&","and"),"[\'’]",""),"[^a-z0-9]","")';
}

/**
 * "Row 2 to the bottom" of a column. Written with INDEX instead of a plain A2:A so the
 * start can never slide: inserting a row above row 2 would turn A2:A into A3:A and put
 * every answer one row above its item.
 */
function fxCol(letter, tab) {
  var col = (tab ? tab + '!' : '') + letter + ':' + letter;
  return 'INDEX(' + col + ',' + FX_ROWS + '):INDEX(' + col + ',ROWS(' + col + '))';
}
function fxHead(title, body) { return '={"' + title + '";' + body + '}'; }

/**
 * Settings cell: the next shopping day on or after today, from the "Shopping days" setting.
 * A one-off date wins until it has passed.
 */
function fxNextShoppingDay() {
  var look = function (name) { return 'VLOOKUP("' + name + '",$A:$B,2,FALSE)'; };
  return '=LET(days,LOWER(' + look('Shopping days') + '&""),d,SEQUENCE(7,1,TODAY()),' +
    'n,ARRAYFORMULA(MID("sunmontuewedthufrisat",WEEKDAY(d)*3-2,3)),' +
    'usual,MIN(IFERROR(FILTER(d,REGEXMATCH(days,"(^|[^a-z])"&n)),TODAY())),' +
    'one,IFERROR(' + look('One-off shopping date') + ',""),' +
    'IF(ISNUMBER(one),IF(one>=TODAY(),one,usual),usual))';
}

/**
 * Formulas for a tab where people type deals. c = column letters:
 * { item, qty, bought, product, ss, best, store, valid, link, status, ends, sv } (qty, bought, ss optional).
 */
function fxEnds(c) {
  var v = fxCol(c.valid);
  return fxHead('_ends', 'ARRAYFORMULA(IF(' + v + '="","",IFERROR(LET(v,IF(ISNUMBER(' + v + '),' + v +
    ',DATEVALUE(REGEXREPLACE(LOWER(TRIM(' + v + '&"")),"^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,.]?\\s+",""))),' +
    'IF(v<40000,"?",INT(v))),"?")))');
}

/** Store verdict: ss (Superstore itself), yes, yes? (on the list, not confirmed in store), no, unknown. */
function fxStoreVerdict(c) {
  var off = function (col) { return 'OFFSET(Settings!$A$1,start,' + col + ',80,1)'; };
  return fxHead('_store', 'MAP(' + fxCol(c.store) + ',LAMBDA(s,IF(TRIM(s&"")="","",LET(k,' + fxNorm('s') +
    ',IF(REGEXMATCH(k,"superstore"),"ss",LET(start,MATCH("Competitor*",Settings!$A:$A,0),' +
    'names,ARRAYFORMULA(' + fxNorm(off(0)) + '),' +
    'hit,IFERROR(MATCH(1,ARRAYFORMULA((names<>"")*((ISNUMBER(SEARCH(names,k))+ISNUMBER(SEARCH(k,names)))>0)),0),0),' +
    'IF(hit=0,"unknown",IF(REGEXMATCH(LOWER(INDEX(' + off(1) + ',hit)&""),"^y"),' +
    'IF(INDEX(' + off(2) + ',hit)=TRUE,"yes","yes?"),"no"))))))))');
}

function fxStatus(c) {
  var args = [fxCol(c.item)], names = ['item'];
  if (c.bought) { args.push(fxCol(c.bought)); names.push('bought'); }
  if (c.ss) { args.push(fxCol(c.ss)); names.push('ss'); }
  args.push(fxCol(c.best), fxCol(c.ends), fxCol(c.sv));
  names.push('best', 'ends', 'sv');
  var ok = 'IF(ends<shop,"Shop early","Matched")';
  var price = c.ss ? 'IF(ISNUMBER(ss),IF(AND(ss>0,best>=ss),"No match",' + ok + '),' + ok + ')' : ok;
  var core = 'IF(OR(NOT(ISNUMBER(best)),sv=""),"Look up",IF(best<=0,"Look up",' +
    'IF(sv="ss",IF(ISNUMBER(ends),IF(ends<today-300,"Needs date",IF(ends<today,"Ad ended","Superstore sale")),"Superstore sale"),' +
    'IF(NOT(ISNUMBER(ends)),"Needs date",IF(ends<today-300,"Needs date",IF(ends<today,"Ad ended",IF(ends>today+45,"Needs date",' +
    'IF(OR(sv="no",sv="unknown"),"No match",' + price + '))))))))';
  if (c.bought) core = 'IF(bought=TRUE,"Bought",' + core + ')';
  return fxHead('Status', 'LET(today,TODAY(),shop,' + FX_SHOP + ',MAP(' + args.join(',') + ',LAMBDA(' + names.join(',') +
    ',IF(TRIM(item&"")="","",' + core + '))))');
}

function fxSavings(c) {
  var st = fxCol(c.status), ss = fxCol(c.ss), best = fxCol(c.best), q = fxCol(c.qty);
  return fxHead('Savings $', 'ARRAYFORMULA(IF(((' + st + '="Matched")+(' + st + '="Shop early"))*ISNUMBER(' + ss +
    ')*ISNUMBER(' + best + ')=0,"",IFERROR(IF(' + ss + '<=0,"",ROUND(IF(' + ss + '-' + best + '>0,' + ss + '-' + best +
    ',0)*IF(ISNUMBER(' + q + '),IF(' + q + '>4,4,IF(' + q + '<1,1,' + q + ')),1),2)),"")))');
}

function fxFlag(c) {
  var args = [fxCol(c.store), fxCol(c.link), fxCol(c.status), fxCol(c.ends), fxCol(c.sv)];
  var names = ['store', 'link', 'status', 'ends', 'sv'];
  if (c.qty) { args.push(fxCol(c.qty)); names.push('qty'); }
  if (c.ss) { args.push(fxCol(c.ss)); names.push('ss'); }
  var parts = ['IF(status="Shop early","ends "&TEXT(ends,"ddd mmm d")&", before your "&TEXT(shop,"ddd mmm d")&" trip","")'];
  if (c.ss) parts.push('IF(ISNUMBER(ss),IF(ss>0,"","type the Superstore price to see savings"),"type the Superstore price to see savings")');
  parts.push('IF(REGEXMATCH(LOWER(link&""),"^\\s*https?://"),"","paste the ad link so you can show the cashier")');
  if (c.qty) parts.push('IF(ISNUMBER(qty),IF(qty>4,"Ad Match limit is 4 per item",""),"")');
  parts.push('IF(sv="yes?",TRIM(store&"")&" not yet confirmed on your store\'s match list","")');
  return fxHead('Flag', 'LET(shop,' + FX_SHOP + ',MAP(' + args.join(',') + ',LAMBDA(' + names.join(',') +
    ',IF(OR(status="Matched",status="Shop early"),TEXTJOIN("; ",TRUE,' + parts.join(',') + '),""))))');
}

var FX_WHY = {
  lookup: 'Tap Search flyers. If the same brand and size is cheaper at a store Superstore matches, type the price, store and the ad\'s last day here.',
  ssSale: 'Superstore\'s own sale price; no match needed.',
  noDate: 'Type the last day of the ad in "Valid until" (e.g. Dec 18).',
  badDate: 'Can\'t read that date. Type it like Dec 18.',
  farDate: 'That date is more than 6 weeks away. Check the ad\'s last day.',
  oldDate: 'That date is long past. If the ad ends next year, type the year too (like Jan 6 2027).'
};

function fxQuote(s) { return '"' + String(s).replace(/"/g, '""') + '"'; }

/** The "why" text for one row, as a formula fragment over the LAMBDA names status, ss, best, store, ends, sv. */
function fxWhyCore(c) {
  var cheaper = c.ss ? ',IF(ISNUMBER(ss),IF(AND(ss>0,best>=ss),"Not cheaper than Superstore ($"&TEXT(ss,"0.00")&").",""),"")' : '';
  return 'IFS(status="Look up",' + fxQuote(FX_WHY.lookup) + ',status="Superstore sale",' + fxQuote(FX_WHY.ssSale) +
    ',status="Ad ended",IF(sv="ss","Superstore sale ended "&TEXT(ends,"ddd mmm d"),"Ad ended "&TEXT(ends,"ddd mmm d")&"."),' +
    'status="Needs date",IF(ends="?",' + fxQuote(FX_WHY.badDate) + ',IF(ISNUMBER(ends),IF(ends<TODAY(),' + fxQuote(FX_WHY.oldDate) + ',' + fxQuote(FX_WHY.farDate) + '),' + fxQuote(FX_WHY.noDate) + ')),' +
    'status="No match",TEXTJOIN(" ",TRUE,IF(sv="no","Superstore does not match "&TRIM(store&"")&" (Settings).",""),' +
    'IF(sv="unknown",TRIM(store&"")&" is not on your competitor list (Settings). Add it there if Superstore matches it.","")' + cheaper + '),' +
    'TRUE,"")';
}

function fxWhy(c) {
  var args = [fxCol(c.status), fxCol(c.best), fxCol(c.store), fxCol(c.ends), fxCol(c.sv)];
  var names = ['status', 'best', 'store', 'ends', 'sv'];
  if (c.ss) { args.push(fxCol(c.ss)); names.push('ss'); }
  return fxHead('Why / notes', 'MAP(' + args.join(',') + ',LAMBDA(' + names.join(',') + ',' + fxWhyCore(c) + '))');
}

function fxQuery(c) {
  var item = fxCol(c.item), product = fxCol(c.product);
  return 'ENCODEURL(TRIM(SUBSTITUTE(IF(TRIM(' + product + '&"")="",' + item + ',' + product + ')&""," · "," ")))';
}

function fxSearchFlyers(c) {
  return fxHead('Search flyers', 'ARRAYFORMULA(IF(TRIM(' + fxCol(c.item) + '&"")="","",HYPERLINK("https://flipp.com/search/"&' +
    fxQuery(c) + '&"?postal_code="&SUBSTITUTE(' + fxSetting('Postal code') + '&""," ",""),"Search flyers")))');
}

function fxSearchSuperstore(c) {
  return fxHead('Search Superstore', 'ARRAYFORMULA(IF(TRIM(' + fxCol(c.item) + '&"")="","",HYPERLINK("https://www.realcanadiansuperstore.ca/search?search-bar="&' +
    fxQuery(c) + ',"Superstore")))');
}

/** Staples: a good-price alert, or the reason the deal doesn't count. */
function fxStapleAlert(c) {
  var args = [fxCol(c.status), fxCol(c.target), fxCol(c.best), fxCol(c.store), fxCol(c.ends), fxCol(c.sv), fxCol(c.low)];
  var good = 'TEXTJOIN(", ",TRUE,IF(ISNUMBER(target),IF(AND(target>0,best<=target),"at or under your $"&TEXT(target,"0.00")&" target",""),""),' +
    'IF(LOWER(low&"")="yes","among the lowest prices seen",""))';
  return fxHead('Alert', 'MAP(' + args.join(',') + ',LAMBDA(status,target,best,store,ends,sv,low,' +
    'IF(OR(status="Matched",status="Shop early",status="Superstore sale"),LET(why,' + good + ',' +
    'IF(why="",IF(ISNUMBER(target),IF(target>0,"Not a stock-up price: above your $"&TEXT(target,"0.00")&" target.","Type a target price in column B to get alerts."),"Type a target price in column B to get alerts."),' +
    '"GOOD PRICE: $"&TEXT(best,"0.00")&" at "&IF(sv="ss","Superstore (own sale)",TRIM(store&""))&IF(ISNUMBER(ends)," until "&TEXT(ends,"ddd mmm d"),"")&" ("&why&")")),' +
    fxWhyCore(c) + ')))');
}

/* ---------- Column maps ---------- */

var FX_LIST = { item: 'A', qty: 'B', staple: 'C', bought: 'D', product: 'E', status: 'F', searchFlyers: 'G', searchSs: 'H',
  ss: 'I', best: 'J', store: 'K', valid: 'L', link: 'M', savings: 'N', flag: 'O', why: 'P', hist: 'Q', ends: 'R', sv: 'S' };
var FX_STAPLES = { item: 'A', target: 'B', product: 'C', searchFlyers: 'D', best: 'E', store: 'F', valid: 'G', link: 'H',
  status: 'I', alert: 'J', lowSeen: 'K', typical: 'L', low: 'M', alerted: 'N', ends: 'O', sv: 'P' };

/** Header-cell formulas for the List tab, keyed by column letter. */
function listFormulas() {
  var c = FX_LIST, f = {};
  f[c.status] = fxStatus(c);
  f[c.searchFlyers] = fxSearchFlyers(c);
  f[c.searchSs] = fxSearchSuperstore(c);
  f[c.savings] = fxSavings(c);
  f[c.flag] = fxFlag(c);
  f[c.why] = fxWhy(c);
  f[c.ends] = fxEnds(c);
  f[c.sv] = fxStoreVerdict(c);
  return f;
}

function stapleFormulas() {
  var c = FX_STAPLES, f = {};
  f[c.searchFlyers] = fxSearchFlyers(c);
  f[c.status] = fxStatus(c);
  f[c.alert] = fxStapleAlert(c);
  f[c.ends] = fxEnds(c);
  f[c.sv] = fxStoreVerdict(c);
  return f;
}

/* ---------- Checkout tab ---------- */

var CHECKOUT_FIRST_ROW = 8; // the list starts here; rows above are the fixed header

/**
 * One formula lists everything to show at the till: matched items, shop-early items,
 * Superstore's own sales and staples at a good price. Columns B:G; G is the raw ad link
 * (hidden) and column A turns it into a tap-able "Open ad".
 */
function fxCheckoutList() {
  var L_ = FX_LIST, S_ = FX_STAPLES;
  var l = function (k) { return fxCol(L_[k], 'List'); };
  var s = function (k) { return fxCol(S_[k], 'Staples'); };
  return '=LET(shop,' + FX_SHOP + ',' +
    'name,ARRAYFORMULA(IF(TRIM(' + l('product') + '&"")="",' + l('item') + ',' + l('product') + ')),' +
    'T,{name,' + l('best') + ',' + l('store') + ',' + l('ends') + ',' + l('savings') + ',' + l('link') + '},' +
    'st,' + l('status') + ',' +
    'sname,ARRAYFORMULA(IF(TRIM(' + s('product') + '&"")="",' + s('item') + ',' + s('product') + ')),' +
    'U,{sname,' + s('best') + ',' + s('store') + ',' + s('ends') + ',ARRAYFORMULA(IF(' + s('item') + '="","","")),' + s('link') + '},' +
    'skip,{"§","","","","",""},blank,{"","","","","",""},' +
    'head,{"Item","Price","Store","Ad ends","You save",""},' +
    'sec,LAMBDA(title,rows,IF(INDEX(rows,1,1)="§",skip,VSTACK(HSTACK(title,"","","","",""),head,rows,blank))),' +
    'all,VSTACK(' +
    'sec("Show the cashier (max 4 of each)",IFERROR(SORT(FILTER(T,st="Matched"),3,TRUE,1,TRUE),skip)),' +
    'sec("Shop early: these ads end before "&TEXT(shop,"ddd mmm d"),IFERROR(SORT(FILTER(T,st="Shop early"),4,TRUE,3,TRUE),skip)),' +
    'sec("On sale at Superstore already (no match needed)",IFERROR(SORT(FILTER(T,st="Superstore sale"),1,TRUE),skip)),' +
    'sec("Stock up: staples at a good price",IFERROR(SORT(FILTER(U,REGEXMATCH(' + s('alert') + '&"","^GOOD")),3,TRUE,1,TRUE),skip))),' +
    'IFERROR(FILTER(all,INDEX(all,,1)<>"§"),HSTACK("Nothing to price match yet. Add items on the List tab, tap Search flyers, and type any deal you find.","","","","","")))';
}

/** Column A of the Checkout list: "Open ad" links, plus the column heading on header rows. */
function fxCheckoutLinks() {
  var r = CHECKOUT_FIRST_ROW;
  return '=ARRAYFORMULA(IF(C' + r + ':C="Price","Show cashier",IF(REGEXMATCH(LOWER(G' + r + ':G&""),"^\\s*https?://"),HYPERLINK(TRIM(G' + r + ':G),"Open ad"),' +
    'IF(ISNUMBER(C' + r + ':C),"no link",""))))';
}

function fxCheckoutTitle() {
  return '="Price matches for your next trip: "&TEXT(' + FX_SHOP + ',"ddd mmm d")';
}

function fxCheckoutSummary() {
  var st = fxCol(FX_LIST.status, 'List'), sav = fxCol(FX_LIST.savings, 'List');
  return '=LET(st,' + st + ',n,COUNTIF(st,"Matched")+COUNTIF(st,"Shop early"),' +
    'save,SUMIF(st,"Matched",' + sav + ')+SUMIF(st,"Shop early",' + sav + '),' +
    'todo,COUNTIF(st,"Look up")+COUNTIF(st,"Needs date")+COUNTIF(st,"Pick product"),' +
    'ended,COUNTIF(st,"Ad ended"),' +
    'IF(n=0,"No price matches yet.","Save $"&TEXT(save,"0.00")&" on "&n&" item"&IF(n=1,"","s")&" with Ad Match.")&' +
    'IF(todo>0," "&todo&" item"&IF(todo=1,"","s")&" not looked up yet (List tab).","")&' +
    'IF(ended>0," "&ended&" ad"&IF(ended=1," has","s have")&" ended: check this week\'s flyers.",""))';
}

/**
 * Health line: never let a broken list look fine. In order: a formula column someone typed
 * over (names the cell), a data source that is down, Automatic lookup switched on while the
 * add-on script is not running, then stores not yet confirmed.
 */
function fxCheckoutHealth() {
  var c = FX_LIST, sc = FX_STAPLES;
  // scripted: columns the add-on fills in itself in Automatic mode, so plain text there is fine.
  var scripted = {};
  [c.status, c.savings, c.flag, c.why].forEach(function (x) { scripted[x] = true; });
  var bad = function (tab, letters) {
    return letters.map(function (x) {
      var head = tab + '!' + x + '1';
      var gone = tab === 'List' && scripted[x] ? 'AND(NOT(auto),NOT(ISFORMULA(' + head + ')))' : 'NOT(ISFORMULA(' + head + '))';
      return 'IF(' + gone + ',"' + tab + ' tab, heading ' + x + '1",IF(ISERROR(' + head + '),"' + tab + ' tab, cell ' + x +
        '"&(IFERROR(MATCH(TRUE,ARRAYFORMULA(' + fxCol(x, tab) + '<>""),0),0)+1),""))';
    });
  };
  var cells = bad('List', [c.status, c.searchFlyers, c.searchSs, c.savings, c.flag, c.why, c.ends, c.sv])
    .concat(bad('Staples', [sc.searchFlyers, sc.status, sc.alert, sc.ends, sc.sv]));
  return '=LET(start,IFERROR(MATCH("Competitor*",Settings!$A:$A,0),0),' +
    'unconf,IF(start=0,0,COUNTIFS(OFFSET(Settings!$B$1,start,0,80,1),"Yes",OFFSET(Settings!$C$1,start,0,80,1),FALSE)),' +
    'addon,IFERROR(' + fxSetting('Add-on script') + '&"",""),' +
    'run,IF(REGEXMATCH(addon,"^PROBLEM"),"PROBLEM","OK"),' +
    'auto,REGEXMATCH(LOWER(IFERROR(' + fxSetting('Flyer lookup') + '&"","")),"^auto"),' +
    'last,IFERROR(DATEVALUE(REGEXEXTRACT(addon,"\\d{4}-\\d{2}-\\d{2}")),0),' +
    'down,COUNTIF(' + fxCol(c.status, 'List') + ',"Source down"),' +
    'broken,TEXTJOIN("; ",TRUE,' + cells.join(',') + '),' +
    'IF(broken<>"","⚠ Don\'t trust this list: something was typed over a formula ("&broken&"). Clear that cell and the list repairs itself. For a heading in row 1, use Undo, or run the add-on to put it back.",' +
    'IF(run="PROBLEM","⚠ Don\'t trust this list: the add-on script has reported a problem (see the Status tab).",' +
    'IF(down>0,"⚠ Don\'t trust this list: a data source is not working (see the Status tab).",' +
    'IF(AND(auto,last<TODAY()-2),"⚠ Don\'t trust this list: Flyer lookup is set to Automatic, but the add-on script "&' +
    'IF(last=0,"has never run","last ran "&TEXT(last,"ddd mmm d"))&". Set Flyer lookup back to Links only (Settings tab), or run the add-on on a computer.",' +
    'IF(unconf>0,unconf&" store"&IF(unconf=1," is","s are")&" on your match list but not confirmed at your Superstore yet (Settings tab).",' +
    '"Up to date ✓ This list updates by itself."))))))';
}

function fxCheckoutTripNote() {
  return '=IF(IFERROR(' + fxSetting('Add-on script') + '&"","")="","This tick-box needs the add-on script (see the Start here tab).",' +
    '"Tick after shopping: saves the trip to the Trips tab and clears bought items."&' +
    'IFERROR(" Saved so far this year: $"&TEXT(INDIRECT("Trips!H1"),"0.00")&".",""))';
}

/** Fixed top rows of the Checkout tab: [row][col] values/formulas for A1:E5. */
function checkoutHeaderRows() {
  return [
    [fxCheckoutTitle()],
    [fxCheckoutSummary()],
    [fxCheckoutHealth()],
    ['Ad Match is the store\'s call at the till: same brand and size, current ad, up to 4 of each.'],
    ['Record this trip', false, fxCheckoutTripNote()]
  ];
}
