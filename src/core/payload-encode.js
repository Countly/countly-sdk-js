/**
 * Convert a payload object into key-value string pairs suitable for
 * URLSearchParams or form-urlencoded bodies.
 *
 * Behavior:
 *   - `undefined` and `null` values are SKIPPED (omitted from output).
 *     Previously these were coerced via String() to the literal strings
 *     'undefined' / 'null' — corrupting the wire payload.
 *   - Objects and arrays are `JSON.stringify`-ed.
 *   - Everything else is coerced with `String(v)`.
 *
 * Returns an Array<[string, string]> so callers can either feed it directly
 * to `new URLSearchParams(...)` or join it manually for length-checks.
 *
 * @param {Record<string, any>} payload
 * @returns {Array<[string, string]>}
 */
export function encodeParams(payload) {
  const out = [];
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || v === null) continue;
    const encoded = typeof v === 'object' ? JSON.stringify(v) : String(v);
    out.push([k, encoded]);
  }
  return out;
}

/**
 * Canonical wire serializer matching legacy countly-sdk-js
 * `Utils.js#prepareParams` (the string that is BOTH hashed for checksum256 AND
 * sent on the wire — the server recomputes the checksum from the received
 * param string, so the two MUST be byte-identical).
 *
 * Rules (legacy parity):
 *   - keys alphabetically SORTED (`sorted: true`, default); pass
 *     `sorted: false` to preserve insertion order.
 *   - `undefined` AND `null` values are skipped (encodeParams parity — a null
 *     would otherwise be omitted from the wire but hashed as 'null', diverging).
 *   - objects/arrays are `JSON.stringify`-ed, everything else `String()`-coerced.
 *   - values pass through `encodeURIComponent` (space→`%20`, leaves
 *     `! ~ * ' ( )` bare) — NOT URLSearchParams (which uses `+` for space and
 *     percent-encodes `! ~ ' ( )`). KEYS are left unencoded (legacy emits raw
 *     keys; Countly's param keys are always url-safe).
 *   - `checksum256`, if present, is ALWAYS emitted LAST regardless of sort
 *     (legacy appends `&checksum256=HEX` after the sorted string).
 *
 * @param {Record<string, any>} payload
 * @param {{ sorted?: boolean }} [opts]
 * @returns {string}
 */
export function serializeWire(payload, opts = {}) {
  const sorted = opts.sorted !== false;
  const keys = Object.keys(payload ?? {}).filter(k => k !== 'checksum256');
  if (sorted) keys.sort();
  const parts = [];
  for (const k of keys) {
    const v = payload[k];
    if (v === undefined || v === null) continue;
    const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
    parts.push(`${k}=${encodeURIComponent(str)}`);
  }
  let out = parts.join('&');
  if (payload && payload.checksum256 !== undefined && payload.checksum256 !== null) {
    out += `${out ? '&' : ''}checksum256=${encodeURIComponent(String(payload.checksum256))}`;
  }
  return out;
}

/**
 * The text fields of a multipart/form-data request: the payload's parameters
 * sorted by key, objects as JSON, every value as plain text without URL
 * encoding, and the checksum left out. The checksum of such a request is
 * computed over these fields joined as key=value pairs with "&", which is the
 * string the server rebuilds from the fields it receives.
 * @param {Record<string, any>} payload
 * @returns {Array<[string, string]>}
 */
export function formFields(payload) {
  const src = payload ?? {};
  return Object.keys(src)
    .filter((k) => k !== 'checksum256' && src[k] !== undefined && src[k] !== null)
    .sort()
    .map((k) => [k, typeof src[k] === 'object' ? JSON.stringify(src[k]) : String(src[k])]);
}

/**
 * The HTTP method of every request to the Countly server, queued or
 * immediate: always POST, with the data in the body and never in the URL
 * (guide § Making Requests). The legacy `force_post` option has no effect.
 * @returns {'POST'}
 */
export function chooseMethod() {
  return 'POST';
}

/**
 * application/x-www-form-urlencoded escaping of one component, byte-identical
 * to the `URLSearchParams` serializer (space becomes `+`, only `*-._` and
 * alphanumerics stay bare) but without depending on that API, which the
 * script-tag browser floor does not include.
 * @param {string} value
 * @returns {string}
 */
export function formUrlEncode(value) {
  return encodeURIComponent(value)
    .replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, '+');
}

/**
 * Serialize a payload as a form-urlencoded query string (`encodeParams`
 * pairs joined with `&`), identical to `new URLSearchParams(pairs).toString()`.
 * @param {Record<string, any>} payload
 * @returns {string}
 */
export function toQueryString(payload) {
  const parts = [];
  for (const [k, v] of encodeParams(payload ?? {})) {
    parts.push(`${formUrlEncode(k)}=${formUrlEncode(v)}`);
  }
  return parts.join('&');
}

/**
 * Parse a query string into a plain object the way `URLSearchParams` would
 * (`+` and `%20` both read as a space, a bare key reads as an empty value, a
 * later duplicate wins). A leading `?` is ignored.
 * @param {string} query
 * @returns {Record<string, string>}
 */
export function parseQueryString(query) {
  const out = {};
  if (typeof query !== 'string' || query.length === 0) return out;
  const text = query.charAt(0) === '?' ? query.slice(1) : query;
  const decode = (s) => {
    const spaced = s.replace(/\+/g, ' ');
    try { return decodeURIComponent(spaced); } catch { return spaced; }
  };
  for (const pair of text.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = decode(eq === -1 ? pair : pair.slice(0, eq));
    out[key] = eq === -1 ? '' : decode(pair.slice(eq + 1));
  }
  return out;
}

/**
 * UTF-8 byte length of a string without `TextEncoder`.
 * @param {string} text
 * @returns {number}
 */
export function utf8ByteLength(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}
