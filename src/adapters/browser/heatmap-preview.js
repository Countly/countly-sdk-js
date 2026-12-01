// Legacy heatmap recorder-preview whitelisting (countly-sdk-js).
// When a page is opened FROM the Countly dashboard for
// heatmap recording, the dashboard sets `window.name` to `cly:<json>` carrying
// { app_key, token, purpose, url }. The SDK then loads the server-side recorder
// script `<url>/views/heatmap.js`.
//
// SECURITY: the recorder is loaded ONLY when `url` is in the configured
// whitelist PLUS the SDK's own `url` (trailing slashes stripped). The whitelist
// is the entire trust boundary — it prevents the SDK from being tricked (via a
// crafted window.name) into loading JS from an un-whitelisted origin. Default
// (empty whitelist) trusts only the SDK's own url.
//
// Browser-only, init-time, one-shot. Returns true when the recorder was loaded,
// so the caller suppresses tracking for the preview session (legacy set
// ignore_visitor = true).

const stripTrailingSlash = (s) =>
  (typeof s === 'string' && s.charAt(s.length - 1) === '/') ? s.slice(0, -1) : s;

// Legacy storage key format (mirrors src/legacy/storage.js resolveKey): the
// token rides the legacy `cly_token` key so the recorder reads it back via the
// shim's `_internals.getToken`. Namespace-aware for parity with namespaced
// legacy installs.
const tokenKey = (appKey, namespace, key) =>
  namespace ? `${stripTrailingSlash(namespace)}/${appKey}/${key}` : `${appKey}/${key}`;

/**
 * Parse + act on a dashboard heatmap-preview request, gated by the origin
 * whitelist. No-op unless `window.name` carries a valid `cly:` payload for this
 * app whose `url` is whitelisted and whose `purpose` is `heatmap`.
 *
 * @param {Object} args
 * @param {string} args.appKey
 * @param {string} [args.url] - the SDK's configured server url (always trusted)
 * @param {Array<string>} [args.whitelist] - additional trusted origins
 * @param {string} [args.namespace] - legacy storage namespace (token key prefix)
 * @param {boolean} [args.isGlobal] - true for the default/global instance; lets a
 *   payload with no app_key through (legacy `this.#global`)
 * @returns {boolean} true if the recorder was loaded (caller sets ignoreVisitor)
 */
/**
 * The data the dashboard passed: "cly:" + JSON in the window name, or the
 * same JSON after "#cly:" in the URL hash (URL-encoded or not).
 * @returns {Record<string, any>|null}
 */
function readPassedData() {
  const parse = (text) => {
    try { return JSON.parse(text); } catch { /* try the decoded form */ }
    try { return JSON.parse(decodeURIComponent(text)); } catch { return null; }
  };
  const name = window.name;
  if (typeof name === 'string' && name.indexOf('cly:') === 0) return parse(name.slice(4));
  const hash = window.location && window.location.hash;
  if (typeof hash === 'string' && hash.indexOf('#cly:') === 0) return parse(hash.slice(5));
  return null;
}

/**
 * Show a thin loading bar at the top of the page while the overlay script
 * loads.
 * @returns {HTMLElement|null} the bar, or null when it could not be added
 */
function showLoader() {
  try {
    const loader = document.createElement('div');
    loader.id = 'cly-loader';
    loader.style.cssText = 'height:4px;width:100%;position:absolute;z-index:99999;top:0;left:0;background-color:#2EB52B;';
    (document.body || document.documentElement).appendChild(loader);
    return loader;
  } catch {
    return null;
  }
}

export function maybeLoadHeatmapPreview({ appKey, url, whitelist, namespace, isGlobal } = {}) {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !appKey) return false;

    const passed = readPassedData();
    if (!passed || typeof passed !== 'object') return false;

    const appKeyOk = (passed.app_key && passed.app_key === appKey) || (!passed.app_key && !!isGlobal);
    if (!appKeyOk) return false;
    if (!passed.token || !passed.purpose) return false;

    const allowed = (Array.isArray(whitelist) ? whitelist : []).map(stripTrailingSlash);
    if (url) allowed.push(stripTrailingSlash(url));
    if (typeof passed.url !== 'string' || !allowed.includes(stripTrailingSlash(passed.url))) return false;

    if (passed.purpose !== 'heatmap') return false;

    try {
      localStorage.setItem(tokenKey(appKey, namespace, 'cly_token'), passed.token);
    } catch { /* storage unavailable — recorder may fail auth, but the gate held */ }

    const loader = showLoader();
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = stripTrailingSlash(passed.url) + '/views/heatmap.js';
    script.setAttribute('data-cly-heatmap', '1');
    const hideLoader = () => { if (loader && loader.parentNode) loader.parentNode.removeChild(loader); };
    script.onload = hideLoader;
    script.onerror = hideLoader;
    (document.head || document.body || document.documentElement).appendChild(script);
    return true;
  } catch {
    return false;
  }
}
