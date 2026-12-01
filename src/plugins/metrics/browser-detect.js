/**
 * Best-effort UA parsing for the metrics plugin's auto-collection in a
 * browser env. Intentionally minimal — a single navigator + screen pass
 * with hand-rolled regex heuristics. Not a substitute for ua-parser-js;
 * callers can always pass explicit `os`/`browser`/etc. overrides via the
 * metrics plugin opts to bypass this.
 *
 * Returned values are intended to be applied ONLY to fields the developer
 * hasn't already set themselves (the metrics plugin handles that merge).
 */

const matchFirst = (s, re) => {
  if (typeof s !== 'string') return undefined;
  const m = s.match(re);
  return m ? m[1] : undefined;
};

/**
 * Parse OS name + version from a User-Agent string.
 * @param {string} ua
 * @returns {{ os?: string, osVersion?: string }}
 */
export function parseOS(ua) {
  if (typeof ua !== 'string' || !ua) return {};
  if (/Windows NT/i.test(ua)) {
    return { os: 'Windows', osVersion: matchFirst(ua, /Windows NT ([\d.]+)/i) };
  }
  if (/Android/i.test(ua)) {
    return { os: 'Android', osVersion: matchFirst(ua, /Android ([\d.]+)/i) };
  }
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return { os: 'iOS', osVersion: (matchFirst(ua, /OS ([\d_]+) like Mac OS X/i) ?? '').replace(/_/g, '.') || undefined };
  }
  if (/Mac OS X/i.test(ua)) {
    return { os: 'macOS', osVersion: (matchFirst(ua, /Mac OS X ([\d_]+)/i) ?? '').replace(/_/g, '.') || undefined };
  }
  if (/CrOS/i.test(ua)) return { os: 'ChromeOS' };
  if (/Linux/i.test(ua))  return { os: 'Linux' };
  return {};
}

/**
 * Parse browser name + version from a User-Agent string. We check in a
 * specific order because the major browsers' UAs all contain a "Safari/"
 * token; Edge/Chrome/Firefox must be detected before falling back to it.
 *
 * @param {string} ua
 * @returns {{ browser?: string, browserVersion?: string }}
 */
export function parseBrowser(ua) {
  if (typeof ua !== 'string' || !ua) return {};
  let v = matchFirst(ua, /Edg(?:e|A|iOS)?\/([\d.]+)/i);
  if (v) return { browser: 'Edge', browserVersion: v };
  v = matchFirst(ua, /OPR\/([\d.]+)/i);
  if (v) return { browser: 'Opera', browserVersion: v };
  v = matchFirst(ua, /Firefox\/([\d.]+)/i);
  if (v) return { browser: 'Firefox', browserVersion: v };
  v = matchFirst(ua, /Chrome\/([\d.]+)/i);
  if (v) return { browser: 'Chrome', browserVersion: v };
  v = matchFirst(ua, /Version\/([\d.]+).*Safari/i);
  if (v) return { browser: 'Safari', browserVersion: v };
  return {};
}

/**
 * Classify the device as 'mobile' | 'tablet' | 'desktop' from the UA, mirroring
 * legacy countly-sdk-js `userAgentDeviceDetection` (Utils.js) so `_device_type`
 * agrees on the wire. Prefers the UA Client Hints `mobile` flag when present;
 * otherwise the same lowercased-UA regex heuristic (legacy maps its "phone"
 * result to "mobile").
 * @param {string} ua
 * @returns {'mobile'|'tablet'|'desktop'}
 */
export function parseDeviceType(ua) {
  const uaData = (typeof navigator !== 'undefined') ? /** @type {any} */ (navigator).userAgentData : undefined;
  if (uaData && uaData.mobile) return 'mobile';
  if (typeof ua !== 'string' || !ua) return 'desktop';
  const s = ua.toLowerCase();
  const tablet = /(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk|(puffin(?!.*(IP|AP|WP))))/;
  const phone = /(mobi|ipod|phone|blackberry|opera mini|fennec|minimo|symbian|psp|nintendo ds|archos|skyfire|puffin|blazer|bolt|gobrowser|iris|maemo|semc|teashark|uzard)/;
  if (tablet.test(s)) return 'tablet';
  if (phone.test(s)) return 'mobile';
  return 'desktop';
}

/**
 * The guide's `_os` name (guide § Device Metrics) of a browser platform name,
 * or undefined for a name outside the list, such as Chrome OS: a browser SDK
 * then leaves `_os` out and the server derives it from the user agent.
 * @param {any} name - a client hints platform, a parsed OS or navigator.platform
 * @returns {string|undefined}
 */
export function normalizeOsName(name) {
  if (typeof name !== 'string') return undefined;
  const n = name.trim().toLowerCase();
  if (/^win/.test(n)) return 'Windows';
  if (n === 'android') return 'Android';
  if (/^(ios|ipados|iphone|ipad|ipod)/.test(n)) return 'iOS';
  if (/^mac/.test(n)) return 'macOS';
  if (/^linux/.test(n)) return 'Linux';
  return undefined;
}

/**
 * Collect auto-detectable fields from the current browser environment.
 * Returns an object with API-named keys matching the metrics plugin's
 * STANDARD_FIELD_MAP plus an optional `custom.ua` carrying the raw UA.
 * Safe to call in non-browser envs (returns an empty object).
 *
 * @returns {Partial<{
 *   os: string, osVersion: string, resolution: string, locale: string,
 *   browser: string, browserVersion: string, density: number | string,
 *   custom: Record<string, any>,
 * }>}
 */
export function detectBrowserMetrics() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return {};
  const out = {};
  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  const uaData = /** @type {any} */ (navigator).userAgentData;
  const osParsed = parseOS(ua);
  const hinted = uaData && typeof uaData.platform === 'string' && uaData.platform.length ? uaData.platform : undefined;
  const os = hinted !== undefined
    ? normalizeOsName(hinted)
    : (normalizeOsName(osParsed.os) ?? normalizeOsName(typeof navigator.platform === 'string' ? navigator.platform : undefined));
  if (os) {
    out.os = os;
    if (osParsed.osVersion && normalizeOsName(osParsed.os) === os) out.osVersion = osParsed.osVersion;
  }
  const { browser, browserVersion } = parseBrowser(ua);
  if (browser) out.browser = browser;
  if (browserVersion) out.browserVersion = browserVersion;
  out.deviceType = parseDeviceType(ua);
  if (typeof navigator.language === 'string' && navigator.language.length) {
    out.locale = navigator.language;
  }
  if (typeof screen !== 'undefined' && screen.width && screen.height) {
    out.resolution = `${screen.width}x${screen.height}`;
  }
  if (typeof window !== 'undefined' && typeof window.devicePixelRatio === 'number') {
    out.density = window.devicePixelRatio;
  }
  if (ua) {
    out.custom = { _ua: ua };
  }
  return out;
}
