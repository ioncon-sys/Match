/**
 * Data sources: Flipp (competitor flyers) and Superstore (shelf prices).
 *
 * Neither has an official public API. These adapters read the same JSON the
 * public websites use, a few dozen requests a week, cached. Every response is
 * checked for the expected shape; anything unexpected throws a SourceError so
 * the run stops trusting that source instead of writing wrong prices.
 *
 * The parse functions are pure (tested in Node). Fetching goes through
 * httpJson() in Net.js.
 */

function SourceError(source, message) {
  this.name = 'SourceError';
  this.source = source;
  this.message = source + ': ' + message;
}
SourceError.prototype = Object.create(Error.prototype);

var FLIPP_BASE = 'https://backflipp.wishabi.com/flipp';

function flippSearchUrl(query, postal) {
  return FLIPP_BASE + '/items/search?locale=en-ca&postal_code=' + encodeURIComponent(postal.replace(/\s/g, '')) +
    '&q=' + encodeURIComponent(query);
}

function flippFlyersUrl(postal) {
  return FLIPP_BASE + '/flyers?locale=en-ca&postal_code=' + encodeURIComponent(postal.replace(/\s/g, ''));
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  var n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.]/g, ''));
  return isNaN(n) ? null : n;
}

/** Flipp search JSON -> normalised flyer items. Throws SourceError on a changed format. */
function parseFlippSearch(json, linkTemplate) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.items)) {
    throw new SourceError('Flipp', 'search reply has no "items" list (format changed?)');
  }
  var tpl = linkTemplate || 'https://flipp.com/en-ca/item/{id}';
  var items = [], bad = 0;
  json.items.forEach(function (r) {
    var id = r.flyer_item_id || r.id;
    var store = r.merchant_name || r.merchant;
    if (!id || !r.name || !store || !r.valid_to) { bad++; return; }
    items.push({
      id: String(id),
      flyerId: r.flyer_id ? String(r.flyer_id) : '',
      store: String(store),
      name: String(r.name),
      description: String(r.description || ''),
      price: num(r.current_price),
      preText: String(r.pre_price_text || ''),
      postText: String(r.post_price_text || ''),
      saleStory: String(r.sale_story || ''),
      validFrom: ymd(r.valid_from || r.valid_to),
      validTo: ymd(r.valid_to),
      url: tpl.replace('{id}', encodeURIComponent(String(id))),
      online: false
    });
  });
  if (json.items.length >= 4 && bad / json.items.length > 0.5) {
    throw new SourceError('Flipp', bad + ' of ' + json.items.length + ' items are missing name/store/dates (format changed?)');
  }
  // Online-only listings come back separately; keep them only so they can be shown as rejected.
  (Array.isArray(json.ecom_items) ? json.ecom_items : []).forEach(function (r) {
    if (!r.name || !(r.merchant_name || r.merchant)) return;
    items.push({ id: String(r.id || r.global_id || ''), flyerId: '', store: String(r.merchant_name || r.merchant),
      name: String(r.name), description: String(r.description || ''), price: num(r.current_price),
      preText: '', postText: '', saleStory: '', validFrom: '', validTo: '', url: '', online: true });
  });
  return items;
}

/** Flipp flyers JSON -> {signature, flyers:[{id, store, validFrom, validTo}]}. */
function parseFlippFlyers(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.flyers)) {
    throw new SourceError('Flipp', 'flyer list reply has no "flyers" list (format changed?)');
  }
  var flyers = json.flyers.filter(function (f) {
    var cats = f.categories || f.categories_csv || '';
    var c = Array.isArray(cats) ? cats.join(',') : String(cats);
    return !c || /grocer/i.test(c);
  }).map(function (f) {
    return { id: String(f.id), store: String(f.merchant || f.merchant_name || ''),
      validFrom: ymd(f.valid_from), validTo: ymd(f.valid_to) };
  });
  if (!flyers.length) throw new SourceError('Flipp', 'no grocery flyers found for this postal code');
  var sig = flyers.map(function (f) { return f.id; }).sort().join(',');
  return { signature: sig, flyers: flyers };
}

/**
 * Superstore product search. The website's product API needs an endpoint,
 * a site key and a store ID; these live in Script Properties / Settings and
 * are checked by "Check data sources". When not set up, the lookup is OFF and
 * the sheet says so (you can type the shelf price once instead).
 */
function superstoreSearchBody(query, storeId, todayYmd) {
  var d = todayYmd.split('-');
  return {
    pagination: { from: 0, size: 12 },
    banner: 'superstore',
    cartId: '',
    lang: 'en',
    date: d[2] + d[1] + d[0],
    storeId: String(storeId),
    pcId: null,
    pickupType: 'STORE',
    offerType: 'ALL',
    term: query
  };
}

/** Superstore search JSON -> candidates. Accepts the known reply shapes; throws if none fit. */
function parseSuperstoreSearch(json) {
  if (!json || typeof json !== 'object') throw new SourceError('Superstore', 'empty reply');
  var list = json.results || json.products ||
    (json.data && (json.data.products || (json.data.productSearch && json.data.productSearch.products))) || null;
  if (!Array.isArray(list)) throw new SourceError('Superstore', 'search reply has no product list (format changed?)');
  var out = [];
  list.forEach(function (r) {
    var name = r.name || r.title;
    if (!name) return;
    var priceObj = (r.prices && r.prices.price) || r.price || {};
    var price = typeof priceObj === 'number' ? priceObj : num(priceObj.value);
    var unit = (priceObj && priceObj.unit) || '';
    var sizeText = String(r.packageSize || r.size || '');
    var sizes = parseSizes(sizeText + ' ' + name).filter(function (s) { return s.min === s.max; });
    var link = r.link || r.url || '';
    if (link && link.charAt(0) === '/') link = 'https://www.realcanadiansuperstore.ca' + link;
    out.push({
      name: String(name),
      brand: String(r.brand || ''),
      sizeText: sizeText || (sizes[0] ? formatSize(sizes[0]) : ''),
      size: sizes[0] || null,
      code: String(r.code || r.productId || r.id || ''),
      superstorePrice: /kg|lb|100g/i.test(unit) ? null : price,
      url: link,
      source: 'superstore',
      perWeight: /kg|lb|100g/i.test(unit)
    });
  });
  if (list.length && !out.length) throw new SourceError('Superstore', 'products had no names (format changed?)');
  return out;
}

/* ---------- Links a person taps (no automated reading) ---------- */

function flippWebSearchUrl(query, postal) {
  return 'https://flipp.com/search/' + encodeURIComponent(query) + '?postal_code=' +
    encodeURIComponent(String(postal || '').replace(/\s/g, ''));
}

function superstoreWebSearchUrl(query) {
  return 'https://www.realcanadiansuperstore.ca/search?search-bar=' + encodeURIComponent(query);
}

/** Safe HYPERLINK formula for a cell. */
function linkFormula(url, label) {
  return '=HYPERLINK("' + String(url).replace(/"/g, '%22') + '","' + String(label).replace(/"/g, "'") + '")';
}
