import { getGlobal } from '../../core/global.js';

/**
 * What the metrics plugin collects by itself in a browser: the platform from
 * the user agent client hints, the device type, the locale, the screen
 * resolution and density, and the user agent string. The operating system and
 * the browser are not guessed from the user agent string: the server derives
 * them from `_ua` when a request does not name them, and the metrics plugin
 * adds the precise client hints where the browser gives them.
 *
 * Returned values are intended to be applied ONLY to fields the developer
 * hasn't already set themselves (the metrics plugin handles that merge).
 */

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
 * @param {any} name - a client hints platform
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
 * Whether the code runs in a page or in a web worker of a browser. An edge
 * runtime can have a `navigator` too, but that one describes the runtime.
 * @returns {boolean}
 */
export function inBrowser() {
  if (typeof navigator === 'undefined' || !navigator) return false;
  if (typeof window !== 'undefined') return true;
  const { WorkerNavigator } = /** @type {any} */ (getGlobal());
  return typeof WorkerNavigator === 'function' && navigator instanceof WorkerNavigator;
}

/**
 * Collect the fields the current browser gives without a request: the
 * platform from the user agent client hints (`navigator.userAgentData`), the
 * device type, the locale, the screen resolution and density, and the user
 * agent string as `custom._ua`. Without client hints the operating system is
 * left out, and the server derives it, its version and the browser from
 * `_ua`. Returns API-named keys of the metrics plugin's STANDARD_FIELD_MAP.
 * A web worker has no screen. Safe to call in non-browser envs (returns an
 * empty object).
 *
 * @returns {Partial<{
 *   os: string, resolution: string, locale: string, deviceType: string,
 *   density: number | string, custom: Record<string, any>,
 * }>}
 */
export function detectBrowserMetrics() {
  if (!inBrowser()) return {};
  const out = {};
  const ua = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
  const uaData = /** @type {any} */ (navigator).userAgentData;
  const os = uaData && typeof uaData.platform === 'string' && uaData.platform.length ? normalizeOsName(uaData.platform) : undefined;
  if (os) out.os = os;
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
