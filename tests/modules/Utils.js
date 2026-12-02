// Legacy compat shim for cypress specs ported from countly-sdk-js, which do
// `require("../../modules/Utils.js")` (resolves to tests/modules/). Re-creates the Utils helpers those
// specs exercise. Implementations mirror the new SDK's behavior so the specs
// validate real wire output.

// Re-export the browser UA utilities the user_agent spec exercises straight
// from the SDK source so the spec validates the real implementation rather
// than a copy.
export {
  currentUserAgentDataString,
  parseWindowsVersionFromPlatformVersion,
  getUserAgentClientHints,
} from '../../src/adapters/browser/user-agent.js';

export { gzipRequestBody } from '../../src/adapters/shared/gzip-body.js';

/**
 * SHA-256 checksum of `data + salt`, UPPERCASE hex — matching the web SDK's
 * wire format (and the new SDK's checksum256).
 * @param {string} data
 * @param {string} [salt]
 * @returns {Promise<string>}
 */
export async function calculateChecksum(data, salt) {
  const input = String(data) + (salt || '');
  const enc = new TextEncoder().encode(input);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', enc);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
