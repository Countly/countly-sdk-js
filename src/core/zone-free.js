import { getGlobal } from './global.js';

/**
 * The value a property had before zone.js patched it. Angular apps load
 * zone.js, which wraps timers and event listeners so that each of them runs
 * Angular's change detection and keeps the app from becoming stable while it
 * is pending. The SDK's own timers and listeners use the originals, so that
 * they do neither. zone.js keeps each original under the name
 * `Zone.__symbol__` gives; without zone.js, or for what it did not patch, this
 * is the property itself.
 * @param {any} target - the object holding the property, for example the global object
 * @param {string} name - the property name, for example "setTimeout"
 * @returns {any} the original value
 */
export function getZoneJsOriginal(target, name) {
  const zone = getGlobal().Zone;
  let original;
  if (zone && typeof zone.__symbol__ === 'function') {
    original = target[zone.__symbol__(name)];
  }
  return original || target[name];
}

/**
 * setTimeout for the SDK's own work, outside any zone.js zone.
 * @param {Function} callback
 * @param {number} [delay] - milliseconds to wait
 * @returns {any} the timer id
 */
export function sdkSetTimeout(callback, delay) {
  const g = getGlobal();
  return getZoneJsOriginal(g, 'setTimeout').call(g, callback, delay);
}

/**
 * clearTimeout for timers started with sdkSetTimeout.
 * @param {any} id - the timer id
 */
export function sdkClearTimeout(id) {
  const g = getGlobal();
  getZoneJsOriginal(g, 'clearTimeout').call(g, id);
}

/**
 * setInterval for the SDK's own work, outside any zone.js zone.
 * @param {Function} callback
 * @param {number} [delay] - milliseconds between the runs
 * @returns {any} the timer id
 */
export function sdkSetInterval(callback, delay) {
  const g = getGlobal();
  return getZoneJsOriginal(g, 'setInterval').call(g, callback, delay);
}

/**
 * clearInterval for timers started with sdkSetInterval.
 * @param {any} id - the timer id
 */
export function sdkClearInterval(id) {
  const g = getGlobal();
  getZoneJsOriginal(g, 'clearInterval').call(g, id);
}

/**
 * Listen to an event outside any zone.js zone. A target without listener
 * functions is ignored.
 * @param {any} target - the event target
 * @param {string} type - the event name
 * @param {Function} listener
 * @param {boolean|object} [options] - as for addEventListener
 */
export function sdkAddListener(target, type, listener, options) {
  if (target === null || target === undefined) return;
  const add = getZoneJsOriginal(target, 'addEventListener');
  if (typeof add !== 'function') return;
  if (options === undefined) add.call(target, type, listener);
  else add.call(target, type, listener, options);
}

/**
 * Stop listening to an event added with sdkAddListener.
 * @param {any} target - the event target
 * @param {string} type - the event name
 * @param {Function} listener - the listener that was added
 * @param {boolean|object} [options] - as for removeEventListener
 */
export function sdkRemoveListener(target, type, listener, options) {
  if (target === null || target === undefined) return;
  const remove = getZoneJsOriginal(target, 'removeEventListener');
  if (typeof remove !== 'function') return;
  if (options === undefined) remove.call(target, type, listener);
  else remove.call(target, type, listener, options);
}
