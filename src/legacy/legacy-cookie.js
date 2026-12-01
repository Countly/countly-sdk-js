/**
 * The cookie value format of countly-sdk-js: a value that a cookie can carry
 * as it is stays as it is, so that every version of that SDK can read it; any
 * other value gets the `~cly~` prefix and is URI-encoded.
 */
export const ENCODED_COOKIE_PREFIX = '~cly~';

/**
 * A value in the cookie format of countly-sdk-js.
 * @param {*} value - the value to write
 * @returns {string} the cookie value
 */
export function encodeLegacyCookieValue(value) {
  const text = String(value);
  // eslint-disable-next-line no-control-regex
  if (/[;\u0000-\u001f\u007f]|^\s|\s$/.test(text) || text.indexOf(ENCODED_COOKIE_PREFIX) === 0) {
    return ENCODED_COOKIE_PREFIX + encodeURIComponent(text);
  }
  return text;
}

/**
 * A cookie value in the format of countly-sdk-js, read as that SDK reads it:
 * a value with the `~cly~` prefix is URI-decoded, any other value stays as it is.
 * @param {string | null} raw - the cookie value as it is stored
 * @returns {string | null} the value
 */
export function decodeLegacyCookieValue(raw) {
  if (typeof raw !== 'string' || raw.indexOf(ENCODED_COOKIE_PREFIX) !== 0) return raw;
  try { return decodeURIComponent(raw.slice(ENCODED_COOKIE_PREFIX.length)); } catch { return raw; }
}
