/**
 * The number in a text, as the server reads one: the web SDK sent such a text
 * as it was given.
 * @param {any} value
 * @returns {any} any other value as it is
 */
export function numberFrom(value) {
  return typeof value === 'string' && !isNaN(parseFloat(value)) && isFinite(value) ? parseFloat(value) : value;
}

/**
 * What JSON makes of a value: a Date becomes its text and a BigInt its digits,
 * so that an ID keeps every digit.
 * @param {any} value
 * @returns {any} a copy of an object or a list, and the value itself when JSON can not encode it
 */
export function jsonValue(value) {
  if (typeof value === 'bigint') return String(value);
  if (value === null || typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value, (key, item) => (typeof item === 'bigint' ? String(item) : item)));
  } catch {
    return value;
  }
}

/**
 * A copy of segmentation or custom properties with what JSON makes of each
 * value.
 * @param {any} map
 * @returns {any} anything but an object as it is
 */
export function jsonValues(map) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return map;
  const out = {};
  for (const key of Object.keys(map)) out[key] = jsonValue(map[key]);
  return out;
}

/**
 * A copy of an event of the classic API with its count, sum and duration as
 * numbers. The server keeps the whole part of a count.
 * @param {any} event
 * @returns {any} anything but an object as it is
 */
export function eventFrom(event) {
  if (!event || typeof event !== 'object') return event;
  const out = { ...event };
  for (const field of ['count', 'sum', 'dur']) {
    if (out[field] !== undefined) out[field] = numberFrom(out[field]);
  }
  if (typeof out.count === 'number' && out.count > 1) out.count = Math.floor(out.count);
  if (out.segmentation) out.segmentation = jsonValues(out.segmentation);
  return out;
}

/**
 * A copy of a widget's answers with the rating as a number.
 * @param {any} answers
 * @returns {any} anything but an object with a rating as it is
 */
export function ratingFrom(answers) {
  return answers && typeof answers === 'object' && typeof answers.rating === 'string'
    ? { ...answers, rating: numberFrom(answers.rating) } : answers;
}
