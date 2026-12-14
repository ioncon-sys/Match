/**
 * Pure helpers: dates in Vancouver time, text normalisation, package sizes.
 * No Google services here, so these run in Node tests too.
 */

var TZ = 'America/Vancouver';
var DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** 'YYYY-MM-DD' for a Date (or ISO string) as seen in Vancouver. */
function ymd(d) {
  var date = isDate_(d) ? d : new Date(d);
  if (isNaN(date.getTime())) return '';
  if (typeof Utilities !== 'undefined' && Utilities.formatDate) return Utilities.formatDate(date, TZ, 'yyyy-MM-dd');
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

/** Day of week (0 = Sunday) of a 'YYYY-MM-DD' string. */
function dowOf(ymdStr) {
  var p = ymdStr.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

function addDays(ymdStr, n) {
  var p = ymdStr.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.toISOString().slice(0, 10);
}

/** "Mon, Tue, Fri" -> [1, 2, 5]. Unknown words are ignored. */
function parseShoppingDays(text) {
  var out = [];
  String(text || '').toLowerCase().split(/[^a-z]+/).forEach(function (w) {
    var i = DAY_NAMES.indexOf(w.slice(0, 3));
    if (w.length >= 3 && i >= 0 && out.indexOf(i) < 0) out.push(i);
  });
  return out.sort();
}

/**
 * Next shopping day on or after today ('YYYY-MM-DD'); today if no days set.
 * A one-off date ("we're going Thursday this week") wins until that day has passed.
 */
function nextShoppingDay(todayYmd, days, oneOff) {
  if (oneOff && oneOff >= todayYmd) return oneOff;
  if (!days || !days.length) return todayYmd;
  for (var i = 0; i < 7; i++) {
    var d = addDays(todayYmd, i);
    if (days.indexOf(dowOf(d)) >= 0) return d;
  }
  return todayYmd;
}

/** 'YYYY-MM-DD' -> 'Thu Dec 18'. */
function prettyDay(ymdStr) {
  if (!ymdStr) return '';
  var p = ymdStr.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  var names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return names[d.getUTCDay()] + ' ' + months[d.getUTCMonth()] + ' ' + d.getUTCDate();
}

/** Lowercase, strip accents and punctuation, collapse spaces. */
function norm(s) {
  return String(s || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

var STOPWORDS = ['the', 'and', 'or', 'of', 'with', 'a', 'an', 'in', 'for', 'pack', 'pk',
  'selected', 'varieties', 'variety', 'assorted', 'or', 'each', 'ea', 'product', 'products'];

/** Meaningful words of a name, without sizes and filler. */
function tokens(s) {
  return norm(s).split(' ').filter(function (w) {
    return w && STOPWORDS.indexOf(w) < 0 && !/^\d/.test(w) && SIZE_UNITS[w] === undefined;
  });
}

/** Unit -> [base unit, factor]. Base units: g, ml, count. */
var SIZE_UNITS = {
  g: ['g', 1], gr: ['g', 1], gram: ['g', 1], grams: ['g', 1],
  kg: ['g', 1000], kgs: ['g', 1000], kilo: ['g', 1000],
  lb: ['g', 453.592], lbs: ['g', 453.592], oz: ['g', 28.3495],
  ml: ['ml', 1], l: ['ml', 1000], lt: ['ml', 1000], litre: ['ml', 1000], litres: ['ml', 1000],
  liter: ['ml', 1000], liters: ['ml', 1000],
  ct: ['count', 1], count: ['count', 1], pk: ['count', 1], pack: ['count', 1], rolls: ['count', 1],
  un: ['count', 1], pcs: ['count', 1]
};

/**
 * Find package sizes in text. Returns a list of
 * {base, min, max, multi} where min/max are in base units.
 * Handles "10 kg", "1.36kg", "6 x 355 mL", "12 pk", "1.5-2 kg", "650 g - 1 kg".
 */
function parseSizes(text) {
  var t = String(text || '').toLowerCase().replace(/(\d),(\d)/g, '$1.$2')
    .replace(/[\u2013\u2014]/g, '-').replace(/[^a-z0-9.\-]+/g, ' ').replace(/\s+/g, ' ');
  var out = [];
  var unitAlt = Object.keys(SIZE_UNITS).sort(function (a, b) { return b.length - a.length; }).join('|');
  var num = '(\\d+(?:\\.\\d+)?)';
  var reMulti = new RegExp(num + '\\s*x\\s*' + num + '\\s*(' + unitAlt + ')\\b', 'g');
  var reRange = new RegExp(num + '\\s*(' + unitAlt + ')?\\s*(?:-|to)\\s*' + num + '\\s*(' + unitAlt + ')\\b', 'g');
  var reOne = new RegExp(num + '\\s*(' + unitAlt + ')\\b', 'g');
  var m, used = [];
  function mark(m) { used.push([m.index, m.index + m[0].length]); }
  function isUsed(i) { return used.some(function (r) { return i >= r[0] && i < r[1]; }); }

  while ((m = reMulti.exec(t))) {
    var u = SIZE_UNITS[m[3]];
    var v = Number(m[1]) * Number(m[2]) * u[1];
    out.push({ base: u[0], min: v, max: v, multi: Number(m[1]) });
    mark(m);
  }
  while ((m = reRange.exec(t))) {
    if (isUsed(m.index)) continue;
    var u2 = SIZE_UNITS[m[4]];
    var u1 = m[2] ? SIZE_UNITS[m[2]] : u2;
    if (u1[0] !== u2[0]) continue;
    out.push({ base: u2[0], min: Number(m[1]) * u1[1], max: Number(m[3]) * u2[1] });
    mark(m);
  }
  while ((m = reOne.exec(t))) {
    if (isUsed(m.index)) continue;
    var u3 = SIZE_UNITS[m[2]];
    var v3 = Number(m[1]) * u3[1];
    out.push({ base: u3[0], min: v3, max: v3 });
  }
  return out;
}

/** Display a single size like "1.36 kg" / "355 mL" / "12 ct". */
function formatSize(s) {
  if (!s) return '';
  var v = s.min;
  if (s.base === 'g') return v >= 1000 ? round2(v / 1000) + ' kg' : round2(v) + ' g';
  if (s.base === 'ml') return v >= 1000 ? round2(v / 1000) + ' L' : round2(v) + ' mL';
  return round2(v) + ' ct';
}

function round2(n) { return Math.round(n * 100) / 100; }

/** Two sizes are "the same size" if within 1% (rounding on labels: 1.36 kg vs 1360 g). */
function sameSize(a, b) {
  if (!a || !b || a.base !== b.base) return false;
  return Math.abs(a.min - b.min) <= Math.max(a.min, b.min) * 0.01;
}

/** Is size s (single) inside the range r (allowing 1% slack)? */
function sizeInRange(s, r) {
  if (!s || !r || s.base !== r.base) return false;
  return s.min >= r.min * 0.99 && s.min <= r.max * 1.01;
}

function money(n) {
  return (n === null || n === undefined || n === '' || isNaN(n)) ? '' : Math.round(n * 100) / 100;
}

/** Percentile (0-100) of a number list; null when empty. */
function percentile(list, p) {
  var a = list.filter(function (x) { return typeof x === 'number' && !isNaN(x); }).sort(function (x, y) { return x - y; });
  if (!a.length) return null;
  var idx = (p / 100) * (a.length - 1);
  var lo = Math.floor(idx), hi = Math.ceil(idx);
  return a[lo] + (a[hi] - a[lo]) * (idx - lo);
}

/** Stable key for an item typed by a person: "Corn Flour " -> "corn flour". */
function itemKey(s) { return norm(s); }

/** True for a date value (works for dates from the sheet as well as ones made in code). */
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

/**
 * Text that came from outside (a flyer, a recipe) on its way into a cell. A cell that starts
 * with "=", "+", "-" or "@" would be read as a formula, so those leading characters are dropped.
 */
function cellText(v) {
  return String(v === null || v === undefined ? '' : v).replace(/^[\s=+@-]+/, '').trim();
}
