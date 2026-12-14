/**
 * Polite web access: one request at a time, a pause between requests,
 * a cap per run, and clear errors when a site refuses or changes.
 */

function Net(maxRequests) {
  this.count = 0;
  this.max = maxRequests || 150;
}

Net.prototype.json = function (source, url, opts) {
  opts = opts || {};
  if (this.count >= this.max) {
    throw new SourceError(source, 'stopped at the limit of ' + this.max + ' web requests for one run (Settings).');
  }
  if (this.count > 0) Utilities.sleep(1200);
  this.count++;
  var params = {
    method: opts.method || 'get',
    muteHttpExceptions: true,
    followRedirects: true,
    headers: Object.assign({ Accept: 'application/json' }, opts.headers || {})
  };
  if (opts.body) {
    params.contentType = 'application/json';
    params.payload = JSON.stringify(opts.body);
  }
  var res;
  try {
    res = UrlFetchApp.fetch(url, params);
  } catch (e) {
    throw new SourceError(source, 'could not connect (' + e.message + ')');
  }
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code === 429) throw new SourceError(source, 'asked us to slow down (HTTP 429). Will try again next run.');
  if (code === 401 || code === 403) throw new SourceError(source, 'refused access (HTTP ' + code + '). The site may be blocking automated requests.');
  if (code >= 400) throw new SourceError(source, 'error HTTP ' + code + ': ' + text.slice(0, 160));
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new SourceError(source, 'reply was not data (got a web page instead). The site may have changed or be blocking us.');
  }
};

/** Superstore lookup settings (Script Properties). Off unless all three are set. */
function superstoreConfig_(settings) {
  var p = PropertiesService.getScriptProperties();
  var url = p.getProperty('SS_SEARCH_URL') || '';
  var key = p.getProperty('SS_API_KEY') || '';
  var on = !!(url && key && settings.storeId);
  return { on: on, url: url, key: key, storeId: settings.storeId };
}

function superstoreSearch_(net, cfg, query) {
  var json = net.json('Superstore', cfg.url, {
    method: 'post',
    headers: { 'x-apikey': cfg.key, 'Site-Banner': 'superstore', 'x-application-type': 'Web',
      'x-loblaw-tenant-id': 'ONLINE_GROCERIES', 'Accept-Language': 'en' },
    body: superstoreSearchBody(query, cfg.storeId, ymd(new Date()))
  });
  return parseSuperstoreSearch(json);
}

function flippSearch_(net, settings, query) {
  return parseFlippSearch(net.json('Flipp', flippSearchUrl(query, settings.postal)), settings.linkTemplate);
}

function flippFlyers_(net, settings) {
  return parseFlippFlyers(net.json('Flipp', flippFlyersUrl(settings.postal)));
}

/** Claude API call for recipes. Key in Script Properties: ANTHROPIC_API_KEY. */
function claudeRecipe_(text) {
  var key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) throw new Error('No Claude API key yet. On a computer: Price Match menu > Set Claude API key.');
  var res = UrlFetchApp.fetch(CLAUDE_URL, {
    method: 'post',
    muteHttpExceptions: true,
    contentType: 'application/json',
    headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
    payload: JSON.stringify(buildRecipeRequest(text))
  });
  var json;
  try { json = JSON.parse(res.getContentText()); } catch (e) { throw new Error('Claude API reply was not readable (HTTP ' + res.getResponseCode() + ').'); }
  if (res.getResponseCode() >= 400) {
    throw new Error('Claude API error ' + res.getResponseCode() + ': ' + (json.error ? json.error.message : ''));
  }
  return parseRecipeResponse(json);
}
