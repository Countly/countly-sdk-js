/**
 * The runtime global object, resolved without touching `globalThis` as a bare
 * reference: `globalThis` only exists from 2019-era engines, while the
 * script-tag bundle must also load on older browsers where only `self` or
 * `window` is defined.
 * @returns {any}
 */
export function getGlobal() {
  if (typeof globalThis !== 'undefined') return globalThis;
  if (typeof self !== 'undefined') return self;
  if (typeof window !== 'undefined') return window;
  if (typeof global !== 'undefined') return global;
  return {};
}
