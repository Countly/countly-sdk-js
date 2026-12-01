import { getGlobal } from './global.js';

/**
 * Thin wrapper around platform crypto.randomUUID().
 *
 * Falls back to a Math.random-based UUID v4 if crypto.randomUUID is unavailable
 * (older browsers, or pages served over plain HTTP, where browsers expose it
 * only to secure contexts). The fallback is NOT cryptographically secure, but
 * is acceptable for non-secret SDK device IDs where collision-resistance is
 * sufficient.
 * @returns {string}
 */
export function randomUUID() {
  const cryptoApi = getGlobal().crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Legacy-parity 21-char event id (countly-sdk-js Utils.js#secureRandom):
 * 8 random hex-alphabet chars + the 13-digit `Date.now()` string.
 *
 * This is used for EVENT ids (events, views, and the cvid/pvid/peid chain that
 * inherits them) so the modern SDK's wire format matches the legacy 21-char
 * shape. DEVICE ids stay UUID-36 via `randomUUID()`.
 * @returns {string} 21-char id
 */
export function secureRandom21() {
  const d = Date.now();
  let prefix = '';
  for (let i = 0; i < 8; i++) {
    const r = ((d + Math.random() * 16) % 16) | 0;
    prefix += r.toString(16);
  }
  return prefix + Date.now().toString();
}
