/**
 * Legacy UTM-campaign + referrer helpers (countly-sdk-js ports).
 *
 * UTM: at init the legacy SDK reads a
 * search-query string (custom `getSearchQuery` config fn or
 * `window.location.search`) and collects `utm_<tag>=<value>` params whose
 * tag is enabled in the `utm` config object (default: the five standard
 * tags, all enabled). When at least one enabled tag matched, EVERY enabled
 * tag is written to the user's custom properties — matched tags with their
 * value, unmatched ones as the empty-string "unset" sentinel — and the
 * matched set ("fresh" tags) additionally enriches every view event's
 * segmentation for the rest of the session.
 *
 * Referrer (Constants.js urlParseRE): a referrer is usable
 * as a view segment only when it parses as a URL, has a hostname, that
 * hostname differs from the current page's, and it matches no entry of the
 * `ignore_referrers` config list.
 */

/** Default UTM tag filter — all five standard tags enabled. */
export const DEFAULT_UTM_TAGS = /* @__PURE__ */ Object.freeze({
  source: true, medium: true, campaign: true, term: true, content: true,
});

// Legacy URL-dissecting regex (originally
// from jQuery Mobile). Group 11 is the hostname (port excluded — group 12).
// eslint-disable-next-line no-useless-escape
const urlParseRE = /^(((([^:\/#\?]+:)?(?:(\/\/)((?:(([^:@\/#\?]+)(?:\:([^:@\/#\?]+))?)@)?(([^:\/#\?\]\[]+|\[[^\/\]@#?]+\])(?:\:([0-9]+))?))?)?)?((\/?(?:[^\/\?#]+\/+)*)([^\?#]*)))?(\?[^#]+)?)(#.*)?/;

/**
 * A query string part percent-decoded; a malformed part stays as written.
 * @param {string} part
 * @returns {string}
 */
export function decodeQueryPart(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

/**
 * Parse a search-query string for enabled `utm_*` tags.
 * Strips a leading '?', splits on '&' and at the first '='; names and values
 * are percent-decoded. A param qualifies only when its name starts with
 * `utm_` AND the remainder is enabled (truthy) in `utmCfg`. Malformed
 * segments ('=' missing → value undefined, garbage names) fall through
 * silently, exactly like legacy.
 *
 * @param {string|undefined} searchQuery
 * @param {Record<string, boolean>} utmCfg - enabled-tag filter
 * @returns {{ hasUTM: boolean, utms: Record<string, string> }} tags found
 *   in the query (only enabled ones); `hasUTM` is true when at least one
 *   matched.
 */
export function parseUTMTags(searchQuery, utmCfg) {
  let hasUTM = false;
  const utms = {};
  if (searchQuery && typeof searchQuery === 'string') {
    if (searchQuery.indexOf('?') === 0) searchQuery = searchQuery.substring(1);
    const parts = searchQuery.split('&');
    for (let i = 0; i < parts.length; i++) {
      const separator = parts[i].indexOf('=');
      const name = decodeQueryPart(separator === -1 ? parts[i] : parts[i].slice(0, separator));
      const value = separator === -1 ? undefined : decodeQueryPart(parts[i].slice(separator + 1));
      if (name.indexOf('utm_') === 0 && utmCfg[name.replace('utm_', '')]) {
        utms[name.replace('utm_', '')] = value;
        hasUTM = true;
      }
    }
  }
  return { hasUTM, utms };
}

/**
 * Legacy #isReferrerUsable. `customReferrer` falls back to
 * `document.referrer` (so a bare call checks the live page referrer).
 * Unusable when: not in a browser, empty/undefined, unparseable, no
 * hostname, same hostname as the current page, or matched (substring) by an
 * `ignoreReferrers` entry.
 *
 * @param {string} [customReferrer]
 * @param {string[]} [ignoreReferrers] - legacy `ignore_referrers` config
 * @returns {boolean}
 */
export function isReferrerUsable(customReferrer, ignoreReferrers) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const referrer = customReferrer || document.referrer;
  let isReferrerLegit = false;
  if (typeof referrer === 'undefined' || referrer.length === 0) { /* not usable */
  } else {
    const matches = urlParseRE.exec(referrer);
    if (!matches) { /* not usable */
    } else if (!matches[11]) { /* not usable */
    } else if (matches[11] === window.location.hostname) { /* not usable */
    } else if (ignoreReferrers && ignoreReferrers.length) {
      isReferrerLegit = true;
      for (let k = 0; k < ignoreReferrers.length; k++) {
        if (referrer.indexOf(ignoreReferrers[k]) >= 0) {
          isReferrerLegit = false;
          break;
        }
      }
    } else {
      isReferrerLegit = true;
    }
  }
  return isReferrerLegit;
}

/**
 * Legacy start:1 referrer test (the no-session-cookie landing
 * branch). Unlike isReferrerUsable this does NOT apply the ignore_referrers
 * blocklist: a referrer counts as "external" purely when it parses, has a
 * hostname, and that hostname differs from the current page's. Outside a
 * browser, or for an empty/unparseable/same-host referrer, returns false.
 *
 * @param {string} [customReferrer] - falls back to document.referrer
 * @returns {boolean}
 */
export function isExternalReferrer(customReferrer) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  const referrer = customReferrer || document.referrer;
  if (typeof referrer === 'undefined' || referrer.length === 0) return false;
  const matches = urlParseRE.exec(referrer);
  return !!(matches && matches[11] && matches[11] !== window.location.hostname);
}
