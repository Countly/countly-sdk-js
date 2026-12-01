import { areaOfMethod } from './health-areas.js';

/**
 * Record-time internal limits (guide § SDK Internal Limits). A string longer
 * than its limit is cut, entries beyond the count limit are dropped (the first
 * ones are kept), and every cut or drop is logged as a warning that names the
 * key. Numbers, booleans and other values are never changed.
 */

/**
 * @typedef {{ maxKeyLength: number, maxValueSize: number, maxSegmentationValues: number }} Limits
 */

/**
 * A key cut to the key length limit, with a warning when it was cut.
 * @param {any} key
 * @param {Limits} limits
 * @param {{ warn?: Function }} logger
 * @param {string} fn - the public method, for the log line
 * @param {string} [what] - what the key is, for the log line
 * @returns {any}
 */
export function limitKey(key, limits, logger, fn, what = 'key') {
  if (typeof key !== 'string' || !(limits.maxKeyLength > 0) || key.length <= limits.maxKeyLength) return key;
  const cut = key.slice(0, limits.maxKeyLength);
  logger?.warn?.(`${fn}, the ${what}:[${key}] is longer than ${limits.maxKeyLength} characters and is cut to:[${cut}]`);
  logger?.code?.('w201', areaOfMethod(fn));
  return cut;
}

/**
 * A value cut to the value size limit: a string, or the strings of an array.
 * Other values are returned unchanged.
 * @param {any} value
 * @param {Limits} limits
 * @param {{ warn?: Function }} logger
 * @param {string} fn - the public method, for the log line
 * @param {string} key - the key of the value, for the log line
 * @returns {any}
 */
export function limitValue(value, limits, logger, fn, key) {
  if (Array.isArray(value)) return value.map((item) => limitValue(item, limits, logger, fn, key));
  if (typeof value !== 'string' || !(limits.maxValueSize > 0) || value.length <= limits.maxValueSize) return value;
  logger?.warn?.(`${fn}, the value of key:[${key}] is longer than ${limits.maxValueSize} characters and is cut`);
  logger?.code?.('w202', areaOfMethod(fn));
  return value.slice(0, limits.maxValueSize);
}

/**
 * A copy of a map of the app's data with the limits applied: at most
 * maxSegmentationValues entries, keys cut to maxKeyLength and string values
 * cut to maxValueSize.
 * @param {Record<string, any>|undefined|null} map
 * @param {Limits} limits
 * @param {{ warn?: Function }} logger
 * @param {string} fn - the public method, for the log lines
 * @param {{ count?: boolean }} [opts] - count:false keeps every entry
 * @returns {Record<string, any>|undefined|null}
 */
export function limitMap(map, limits, logger, fn, opts = {}) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return map;
  const out = {};
  const dropped = [];
  let kept = 0;
  for (const [key, value] of Object.entries(map)) {
    if (opts.count !== false && limits.maxSegmentationValues > 0 && kept >= limits.maxSegmentationValues) {
      dropped.push(key);
      continue;
    }
    kept++;
    out[limitKey(key, limits, logger, fn)] = limitValue(value, limits, logger, fn, key);
  }
  if (dropped.length) {
    logger?.warn?.(`${fn}, more than ${limits.maxSegmentationValues} entries were given; dropped:[${dropped.join(', ')}]`);
    logger?.code?.('w203', areaOfMethod(fn));
  }
  return out;
}
