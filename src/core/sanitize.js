import { areaOfMethod } from './health-areas.js';

/**
 * True for a single value that segmentation accepts: a string, a finite
 * number or a boolean.
 * @param {any} v
 * @returns {boolean}
 */
const isPrimitiveValue = (v) => typeof v === 'string'
  || typeof v === 'boolean'
  || (typeof v === 'number' && Number.isFinite(v));

/**
 * True for a value that segmentation and similar maps accept: a string, a
 * finite number, a boolean, or an array of those (guide § Conventions).
 * @param {any} v
 * @returns {boolean}
 */
export const isSegmentationValue = (v) => isPrimitiveValue(v)
  || (Array.isArray(v) && v.every(isPrimitiveValue));

/**
 * True for an object or a list that JSON can encode.
 * @param {any} v
 * @returns {boolean}
 */
export const isJsonObject = (v) => {
  if (!v || typeof v !== 'object') return false;
  try { return JSON.stringify(v) !== undefined; } catch { return false; }
};

/**
 * What the web SDK sends of a segmentation value: also an object, which the
 * server keeps with the event although the dashboard can not show it, and of
 * a list the items that say something.
 * @param {any} v
 * @returns {any} undefined for a value that is left out
 */
const webSdkValue = (v) => {
  if (Array.isArray(v) && isJsonObject(v)) return v.filter((item) => isPrimitiveValue(item) || isJsonObject(item));
  return isPrimitiveValue(v) || isJsonObject(v) ? v : undefined;
};

/**
 * Copy of a segmentation map that keeps only the values segmentation accepts.
 * Every removed entry is logged as a warning naming its key, so a value JSON
 * cannot encode (a circular object, a BigInt, a DOM event) never reaches a
 * queue.
 * @param {any} seg
 * @param {{ warn: Function }} logger
 * @param {string} fn - name of the public method, for the log line
 * @param {boolean} [webSdkRules] - true to accept what the web SDK accepts
 * @returns {Record<string, any> | undefined} undefined when no map was given or it is not an object
 */
export function sanitizeSegmentation(seg, logger, fn, webSdkRules = false) {
  if (seg === undefined || seg === null) return undefined;
  if (typeof seg !== 'object' || Array.isArray(seg)) {
    logger.warn(`${fn}, segmentation must be an object; ignored`);
    logger.code?.('w700', areaOfMethod(fn));
    return undefined;
  }
  const out = {};
  for (const [k, v] of Object.entries(seg)) {
    const value = webSdkRules ? webSdkValue(v) : (isSegmentationValue(v) ? v : undefined);
    if (value !== undefined) out[k] = value;
    if (value === undefined || (Array.isArray(v) && value.length < v.length)) {
      logger.warn(`${fn}, removed ${value === undefined ? 'the segmentation value' : 'a value in the list'} of key:[${k}]; only strings, numbers, booleans and arrays of those are accepted`);
      logger.code?.('w206', areaOfMethod(fn));
    }
  }
  return out;
}

/**
 * Whether a value is an absolute http or https URL. A pattern check, because
 * the oldest supported browsers have no URL constructor.
 * @param {any} value
 * @returns {boolean}
 */
export const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\/[^\s/?#]+(?:[/?#]\S*)?$/i.test(value);

/**
 * The absolute form of a server address, with its trailing slashes. In a page
 * or a worker, a path that starts with "/" is on the page's own domain, and an
 * address that starts with "//" has the page's protocol.
 * @param {any} value - a string or a URL object
 * @returns {any} what was given when it is not an address of this kind
 */
export function resolveServerUrl(value) {
  if (typeof URL === 'function' && value instanceof URL) return value.href;
  if (typeof value !== 'string') return value;
  const url = value.trim();
  const onWeb = typeof location !== 'undefined' && location && /^https?:$/.test(location.protocol);
  if (url.slice(0, 2) === '//') return (onWeb ? location.protocol : 'https:') + url;
  return url.charAt(0) === '/' && onWeb ? `${location.protocol}//${location.host}${url}` : url;
}

/**
 * JSON text of a value for a log line. Never throws.
 * @param {any} value
 * @returns {string}
 */
export function safeStringify(value) {
  try { return JSON.stringify(value); }
  catch { return '[unserializable]'; }
}
