/**
 * Picking one exact product (brand + size) for a typed item like "corn flour".
 * Pure functions, tested in Node.
 *
 * Candidate shape:
 *   { name, brand, sizeText, size, code, superstorePrice, url, source: 'superstore'|'flyer' }
 */

/**
 * Words in front of the item words are taken as the brand:
 * ("corn flour", "Bob's Red Mill Corn Flour 680 g") -> "Bobs Red Mill".
 */
function guessBrand(name, queryTokens) {
  var words = norm(name).split(' ');
  var out = [];
  for (var i = 0; i < words.length; i++) {
    var w = words[i];
    if (queryTokens.indexOf(w) >= 0 || queryTokens.indexOf(w.replace(/s$/, '')) >= 0 || /^\d/.test(w)) break;
    out.push(w);
  }
  if (out.length === words.length) return ''; // never found the item words
  return out.filter(function (w) { return STOPWORDS.indexOf(w) < 0; }).join(' ');
}

/** Same product? Used to group flyer items and count flyer appearances. */
function productKey(c) {
  return [norm(c.brand), tokens(c.name).filter(function (t) { return tokens(c.brand).indexOf(t) < 0; }).sort().join(' '),
    c.size ? formatSize(c.size) : ''].join('|');
}

/**
 * Competitors' own house brands. Superstore doesn't sell these, so they can never be
 * an identical-item match and are never offered as the product.
 */
var COMPETITOR_HOUSE_BRANDS = ['great value', 'equate', 'mainstays', 'parents choice', 'western family',
  'lucerne', 'signature select', 'safeway', 'compliments', 'sensations', 'kirkland', 'kirkland signature',
  'open nature', 'value priced', 'waterfront bistro', 'o organics', 'our finest', 'simply nature',
  'marketside', 'sams choice', 'irresistibles', 'life smart'];

function isCompetitorHouseBrand(brand, name) {
  var b = norm(brand), n = norm(name);
  return COMPETITOR_HOUSE_BRANDS.some(function (h) {
    return (b && (b === h || b.indexOf(h + ' ') === 0)) || n.indexOf(h + ' ') === 0;
  });
}

/** Turn flyer items into product candidates (used when Superstore lookup is off). */
function candidatesFromFlyers(query, flyerItems) {
  var q = tokens(query);
  var seen = {}, out = [];
  flyerItems.forEach(function (fi) {
    if (fi.online) return;
    var text = fi.name + ' ' + (fi.description || '');
    var sizes = parseSizes(text).filter(function (s) { return s.min === s.max; });
    if (!sizes.length) return; // can't be an exact product without a size
    var c = {
      name: fi.name.replace(/,?\s*\d[\d.,]*\s*(x\s*\d[\d.,]*\s*)?[a-zA-Z]+\.?\s*$/, '').trim(),
      brand: guessBrand(fi.name, q),
      sizeText: formatSize(sizes[0]),
      size: sizes[0],
      code: '',
      superstorePrice: null,
      url: '',
      source: 'flyer'
    };
    if (isCompetitorHouseBrand(c.brand, fi.name)) return;
    var k = productKey(c);
    if (!seen[k]) { seen[k] = c; out.push(c); }
  });
  return out;
}

/** How many flyer appearances each product key has (from History + this week). */
function flyerHitCounts(keysSeen) {
  var counts = {};
  keysSeen.forEach(function (k) { counts[k] = (counts[k] || 0) + 1; });
  return counts;
}

/**
 * Score candidates for a query. hitCounts: productKey -> number of competitor flyer appearances.
 * Returns candidates sorted best first, each with .score and .hits.
 */
function rankCandidates(query, candidates, hitCounts) {
  var q = tokens(query);
  hitCounts = hitCounts || {};
  return candidates.map(function (c) {
    var nameTok = tokens(c.brand + ' ' + c.name);
    var cover = q.length ? q.filter(function (t) {
      return nameTok.indexOf(t) >= 0 || nameTok.indexOf(t + 's') >= 0 || nameTok.indexOf(t.replace(/s$/, '')) >= 0;
    }).length / q.length : 0;
    // Penalise very long names a little: "corn flour" vs "corn flour tortilla chips".
    var extra = Math.max(0, nameTok.length - q.length - tokens(c.brand).length);
    var hits = hitCounts[productKey(c)] || 0;
    var score = cover * 0.7 - Math.min(extra, 4) * 0.03 + (c.size ? 0.1 : 0) + Math.min(hits / 5, 1) * 0.2;
    var r = {};
    for (var k in c) r[k] = c[k];
    r.score = Math.round(score * 1000) / 1000;
    r.hits = hits;
    return r;
  }).sort(function (a, b) { return b.score - a.score; });
}

/** Auto-pick only when clearly ahead; otherwise ask the person. */
function choose(ranked) {
  if (!ranked.length) return { pick: null, sure: false };
  var top = ranked[0], second = ranked[1];
  var sure = top.score >= 0.75 && (!second || top.score - second.score >= 0.1) && !!top.size;
  return { pick: top, sure: sure };
}

/** Dropdown label for a candidate. Must be unique and stable. */
function candidateLabel(c) {
  var name = c.brand && norm(c.name).indexOf(norm(c.brand)) !== 0 ? titleCase(c.brand) + ' ' + c.name : c.name;
  var bits = [name.trim(), c.sizeText || (c.size ? formatSize(c.size) : '')];
  if (typeof c.superstorePrice === 'number') bits.push('$' + c.superstorePrice.toFixed(2));
  return bits.filter(String).join(' · ');
}

function titleCase(s) {
  return String(s || '').replace(/\b[a-z]/g, function (m) { return m.toUpperCase(); });
}
