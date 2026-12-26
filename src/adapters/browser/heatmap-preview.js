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

import { getGlobal } from '../../core/global.js';

const stripTrailingSlash = (s) =>
  (typeof s === 'string' && s.charAt(s.length - 1) === '/') ? s.slice(0, -1) : s;

// Legacy storage key format (mirrors src/legacy/storage.js resolveKey): the
// token rides the legacy `cly_token` key so the recorder reads it back via the
// shim's `_internals.getToken`. Namespace-aware for parity with namespaced
// legacy installs.
const tokenKey = (appKey, namespace, key) =>
  namespace ? `${stripTrailingSlash(namespace)}/${appKey}/${key}` : `${appKey}/${key}`;

/**
 * The storage the overlay script uses through `Countly._internals`, for an
 * entry without storage functions of its own.
 * @param {string} appKey
 * @param {string} [namespace]
 * @returns {{ getValueFromStorage: Function, setValueInStorage: Function, removeValueFromStorage: Function }}
 */
const plainStorage = (appKey, namespace) => {
  const quietly = (run) => { try { return run(); } catch { return null; } };
  return {
    getValueFromStorage: (key) => quietly(() => localStorage.getItem(tokenKey(appKey, namespace, key))),
    setValueInStorage: (key, value) => quietly(() => localStorage.setItem(tokenKey(appKey, namespace, key), value)),
    removeValueFromStorage: (key) => quietly(() => localStorage.removeItem(tokenKey(appKey, namespace, key))),
  };
};

/**
 * Put what the overlay script reads on `window.Countly` (guide § Heatmaps,
 * Heatmap Overlay). A Countly object of the page keeps its own functions.
 * @param {{ passed: Record<string, any>, appKey: string, url: string, storage: Record<string, Function> }} args
 */
function exposeToOverlay({ passed, appKey, url, storage }) {
  const page = getGlobal();
  const Countly = page.Countly = page.Countly && typeof page.Countly === 'object' ? page.Countly : {};
  Object.assign(Countly, { passed_data: passed, token: passed.token, app_key: appKey, url });
  if (typeof Countly.getViewUrl !== 'function') Countly.getViewUrl = () => window.location.pathname;
  if (!Countly._internals || typeof Countly._internals !== 'object') Countly._internals = {};
  for (const name of ['getValueFromStorage', 'setValueInStorage', 'removeValueFromStorage']) {
    if (typeof Countly._internals[name] !== 'function') Countly._internals[name] = storage[name];
  }
}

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
 * @param {{ getValueFromStorage: Function, setValueInStorage: Function, removeValueFromStorage: Function }} [args.storage]
 *   the classic storage functions of the instance; localStorage without it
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

export function maybeLoadHeatmapPreview({ appKey, url, whitelist, namespace, isGlobal, storage } = {}) {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined' || !appKey) return false;

    const passed = readPassedData();
    if (!passed || typeof passed !== 'object') return false;

    const appKeyOk = (passed.app_key && passed.app_key === appKey) || (!passed.app_key && !!isGlobal);
    if (!appKeyOk) return false;
    if (!passed.token || !passed.purpose) return false;

    const allowed = (Array.isArray(whitelist) ? whitelist : []).map(stripTrailingSlash);
    if (url) allowed.push(stripTrailingSlash(url));
    const wanted = typeof passed.url === 'string' ? stripTrailingSlash(passed.url) : '';
    const trusted = allowed.find((address) => address === wanted);
    if (!trusted) return false;

    if (passed.purpose !== 'heatmap') return false;

    const store = storage || plainStorage(appKey, namespace);
    // the overlay renews its token; a page loaded again still has the first one in its name or address
    if (store.getValueFromStorage('cly_old_token') !== passed.token) {
      store.setValueInStorage('cly_token', passed.token);
      store.setValueInStorage('cly_old_token', passed.token);
    }
    exposeToOverlay({ passed, appKey, url, storage: store });

    const loader = showLoader();
    const script = document.createElement('script');
    script.type = 'text/javascript';
    // servers let browsers keep this file for a year, so each SDK version asks for it under its own address
    script.src = `${trusted}/views/heatmap.js?v=__SDK_VERSION__`;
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
