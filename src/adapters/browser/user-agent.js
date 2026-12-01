import { DEFAULT_BOT_REGEX } from "./bot-detect.js";

/**
 * User-agent utilities for the browser adapter.
 *
 */

/**
 * Returns the raw user agent string.
 * @param {string} [uaOverride] - a string value to use instead of the UA value
 * @returns {string} raw user agent string
 */
export function currentUserAgentString(uaOverride) {
  if (uaOverride) {
    return uaOverride;
  }

  let uaRaw = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
  if (!uaRaw) {
    uaRaw = currentUserAgentDataString();
  }
  return uaRaw;
}

/**
 * Forms a user agent string from userAgentData by concatenating brand,
 * version, mobile and platform.
 * @param {string} [uaOverride] - a string value to use instead of the UA value
 * @returns {string} user agent string derived from userAgentData
 */
export function currentUserAgentDataString(uaOverride) {
  if (uaOverride) {
    return uaOverride;
  }

  let ua = '';
  if (typeof navigator !== 'undefined' && navigator.userAgentData) {
    ua = navigator.userAgentData.brands.map((e) => {
      return e.brand + ':' + e.version;
    }).join();
    ua += (navigator.userAgentData.mobile ? ' mobi ' : ' ');
    ua += navigator.userAgentData.platform;
  }
  return ua;
}

/**
 * Returns device type information according to the user agent string.
 * @param {string} [uaOverride] - a string value to use instead of the UA value
 * @returns {string} current device type ("desktop", "tablet" or "phone")
 */
export function userAgentDeviceDetection(uaOverride) {
  let userAgent;
  if (uaOverride) {
    userAgent = uaOverride;
  } else if (typeof navigator !== 'undefined' && navigator.userAgentData && navigator.userAgentData.mobile) {
    return 'phone';
  } else {
    userAgent = currentUserAgentString();
  }
  userAgent = userAgent.toLowerCase();

  let device = 'desktop';

  const tabletCheck = /(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk|(puffin(?!.*(IP|AP|WP))))/;
  const phoneCheck = /(mobi|ipod|phone|blackberry|opera mini|fennec|minimo|symbian|psp|nintendo ds|archos|skyfire|puffin|blazer|bolt|gobrowser|iris|maemo|semc|teashark|uzard)/;

  if (tabletCheck.test(userAgent)) {
    device = 'tablet';
  } else if (phoneCheck.test(userAgent)) {
    device = 'phone';
  }

  return device;
}

/**
 * Returns whether the current visitor appears to be a search bot.
 * @param {string} [uaOverride] - a string value to use instead of the UA value
 * @returns {boolean} true when a search bot is detected
 */
export function userAgentSearchBotDetection(uaOverride) {
  if (uaOverride) {
    return DEFAULT_BOT_REGEX.test(uaOverride);
  }

  const uaBot = DEFAULT_BOT_REGEX.test(currentUserAgentString());
  const uaDataBot = DEFAULT_BOT_REGEX.test(currentUserAgentDataString());

  return uaBot || uaDataBot;
}

/**
 * Parses the Windows version from a UA-CH `platformVersion`.
 * Chromium-based browsers report platformVersion major >= 13 for Windows 11
 * and lower values for Windows 10.
 * @param {string} platformVersion - platformVersion from getHighEntropyValues
 * @returns {string|null} "11", "10" or null when not parsable
 */
export function parseWindowsVersionFromPlatformVersion(platformVersion) {
  if (typeof platformVersion !== 'string' || !platformVersion) {
    return null;
  }

  const major = parseInt(platformVersion.split('.')[0], 10);
  if (isNaN(major)) {
    return null;
  }

  return major >= 13 ? '11' : '10';
}

/**
 * Retrieves User-Agent Client Hints (high entropy values) when available and
 * normalizes them into a flat object with the detected browser name/version
 * and (on Windows) the resolved major Windows version.
 * @param {Object} [uaDataOverride] - optional userAgentData override for testing
 * @returns {Promise<Object|null>} resolved hints object, or null when unavailable
 */
export function getUserAgentClientHints(uaDataOverride) {
  const uaData = uaDataOverride
    || ((typeof navigator !== 'undefined' && navigator.userAgentData) ? navigator.userAgentData : null);

  if (!uaData || typeof uaData.getHighEntropyValues !== 'function') {
    return Promise.resolve(null);
  }

  return uaData.getHighEntropyValues([
    'platform',
    'platformVersion',
    'architecture',
    'bitness',
    'model',
    'uaFullVersion',
    'fullVersionList',
  ]).then((values) => {
    if (!values || typeof values !== 'object') {
      return null;
    }

    let browserName = null;
    let browserVersion = null;
    const versionList = Array.isArray(values.fullVersionList) ? values.fullVersionList : [];
    const fallbackList = Array.isArray(uaData.brands) ? uaData.brands : [];

    const normalizeBrand = (brand) => {
      return typeof brand === 'string' ? brand.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
    };

    const isGreaseBrand = (brand) => {
      const normalized = normalizeBrand(brand);
      return normalized.indexOf('notabrand') === 0;
    };

    const isChromiumBrand = (brand) => normalizeBrand(brand) === 'chromium';

    const pickEntry = (list, allowChromiumFallback) => list.find((entry) => {
      if (!entry || !entry.brand) {
        return false;
      }
      if (isGreaseBrand(entry.brand)) {
        return false;
      }
      if (!allowChromiumFallback && isChromiumBrand(entry.brand)) {
        return false;
      }
      return true;
    });

    const browserEntry = pickEntry(versionList, false)
      || pickEntry(fallbackList, false)
      || pickEntry(versionList, true)
      || pickEntry(fallbackList, true);

    if (browserEntry) {
      browserName = browserEntry.brand || null;
      browserVersion = browserEntry.version || null;
    }

    const parsed = {
      platform: values.platform || uaData.platform || null,
      platformVersion: values.platformVersion || null,
      architecture: values.architecture || null,
      bitness: values.bitness || null,
      model: values.model || null,
      uaFullVersion: values.uaFullVersion || null,
      fullVersionList: values.fullVersionList || null,
      browserName: browserName,
      browserVersion: browserVersion,
      windowsVersion: null,
    };

    if (parsed.platform && parsed.platform.toLowerCase() === 'windows') {
      parsed.windowsVersion = parseWindowsVersionFromPlatformVersion(parsed.platformVersion);
    }

    return parsed;
  }).catch(() => null);
}
