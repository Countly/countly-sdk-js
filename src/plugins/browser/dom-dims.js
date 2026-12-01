/**
 * Shared full-document dimension helpers for the browser auto-trackers
 * (clicks / scrolls / heatmap). Ports of legacy ``:
 * `getDocWidth`/`getDocHeight` are the max of scroll/offset/client across
 * `body` + `documentElement`; `getViewportHeight` is the min of the same
 * client/offset heights and `window.innerHeight`.
 *
 * Every helper is null-safe so the plugins remain no-ops outside browsers
 * (the legacy-shim copy in `src/legacy/heatmaps.js` omits these guards
 * because it only runs inside `isBrowser()` — do NOT consolidate the two).
 */

/**
 * @param {[number, number]} scroll  body/documentElement scroll dimension
 * @param {[number, number]} offset  body/documentElement offset dimension
 * @param {[number, number]} client  body/documentElement client dimension
 * @returns {number} the max across all six (0 when unavailable)
 */
function maxDim(scroll, offset, client) {
  return Math.max(Math.max(scroll[0], scroll[1]), Math.max(offset[0], offset[1]), Math.max(client[0], client[1]));
}

/** Legacy — height of the whole document. */
export function getDocHeight() {
  if (typeof document === 'undefined') return 0;
  const D = document;
  const b = D.body ?? {};
  const e = D.documentElement ?? {};
  return maxDim(
    [b.scrollHeight ?? 0, e.scrollHeight ?? 0],
    [b.offsetHeight ?? 0, e.offsetHeight ?? 0],
    [b.clientHeight ?? 0, e.clientHeight ?? 0],
  );
}

/** Legacy — width of the whole document. */
export function getDocWidth() {
  if (typeof document === 'undefined') return 0;
  const D = document;
  const b = D.body ?? {};
  const e = D.documentElement ?? {};
  return maxDim(
    [b.scrollWidth ?? 0, e.scrollWidth ?? 0],
    [b.offsetWidth ?? 0, e.offsetWidth ?? 0],
    [b.clientWidth ?? 0, e.clientWidth ?? 0],
  );
}

/** Legacy — height of the viewable area. */
export function getViewportHeight() {
  if (typeof document === 'undefined') return 0;
  const D = document;
  const b = D.body ?? {};
  const e = D.documentElement ?? {};
  const innerH = typeof window !== 'undefined' && typeof window.innerHeight === 'number' ? window.innerHeight : 0;
  return Math.min(
    Math.min(b.clientHeight ?? 0, e.clientHeight ?? 0),
    Math.min(b.offsetHeight ?? 0, e.offsetHeight ?? 0),
    innerH,
  );
}

/**
 * Legacy `getViewUrl()` default — the current view URL.
 * @returns {String} `window.location.pathname` ('' outside browsers)
 */
export function getViewUrl() {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.pathname ?? '';
}

/**
 * The `domain` segment value; callers leave it out when the config sets
 * trackDomains to false (legacy track_domains).
 * @returns {String} `window.location.hostname` ('' outside browsers)
 */
export function getDomain() {
  if (typeof window === 'undefined' || !window.location) return '';
  return window.location.hostname ?? '';
}

/**
 * Legacy `get_page_coord`: when a click event lacks
 * pageX/pageY (older browsers / synthetic events) but carries clientX/Y,
 * derive page coordinates by adding the document scroll offset, so clicks are
 * recorded in document space (heatmap coordinates) rather than viewport space.
 * Mutates and returns the event (matches the legacy in-place contract).
 * @param {MouseEvent} e
 * @returns {MouseEvent}
 */
export function getPageCoord(e) {
  if (typeof e.pageY === 'undefined' && typeof e.clientX === 'number'
      && typeof document !== 'undefined' && document.documentElement) {
    const b = document.body ?? {};
    const d = document.documentElement;
    e.pageX = e.clientX + (b.scrollLeft ?? 0) + (d.scrollLeft ?? 0);
    e.pageY = e.clientY + (b.scrollTop ?? 0) + (d.scrollTop ?? 0);
  }
  return e;
}
