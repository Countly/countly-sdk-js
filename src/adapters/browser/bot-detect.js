/**
 * Bot / crawler detection for the browser adapter.
 *
 * Callers can swap in a custom regex via `client.config.botRegex` to broaden
 * or narrow the heuristic without forking the SDK.
 */
export const DEFAULT_BOT_REGEX = /(CountlySiteBot|nuhk|Googlebot|GoogleSecurityScanner|Yammybot|Openbot|Slurp|MSNBot|Ask Jeeves\/Teoma|ia_archiver|bingbot|Google Web Preview|Mediapartners-Google|AdsBot-Google|Baiduspider|Ezooms|YahooSeeker|AltaVista|AVSearch|Mercator|Scooter|InfoSeek|Ultraseek|Lycos|Wget|YandexBot|Yandex|YaDirectFetcher|SiteBot|Exabot|AhrefsBot|MJ12bot|TurnitinBot|magpie-crawler|Nutch Crawler|CMS Crawler|rogerbot|Domnutch|ssearch_bot|XoviBot|netseer|digincore|fr-crawler|wesee|AliasIO|contxbot|PingdomBot|BingPreview|HeadlessChrome|Lighthouse)/;

/**
 * Whether the browser only prerenders this page, which the visitor may never
 * see (Page Visibility "prerender" state or the Speculation Rules
 * `document.prerendering` flag).
 * @returns {boolean}
 */
export function isPrerendering() {
  if (typeof document === 'undefined' || !document) return false;
  return document.prerendering === true || document.visibilityState === 'prerender';
}

/**
 * Return true when `userAgent` matches the bot heuristic.
 *
 * Treats undefined/empty UA as "not a bot" — a missing UA on a real visitor
 * is more common (proxy, privacy mode) than a missing UA on a bot, so the
 * safer default is to keep tracking on. A caller that wants the opposite can
 * pass an explicit regex that matches the empty string.
 *
 * @param {string | undefined | null} userAgent
 * @param {RegExp} [customRegex]
 * @returns {boolean}
 */
export function isBot(userAgent, customRegex) {
  if (typeof userAgent !== 'string' || userAgent.length === 0) return false;
  const regex = customRegex instanceof RegExp ? customRegex : DEFAULT_BOT_REGEX;
  return regex.test(userAgent);
}
