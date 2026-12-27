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

import { sha256Hex } from '../../src/core/sha256.js';

export { gzipRequestBody } from '../../src/adapters/shared/gzip-body.js';

/**
 * The checksum of a request with a salt, as the SDK computes it.
 * @param {string} data
 * @param {string} [salt]
 * @returns {Promise<string>}
 */
export const calculateChecksum = (data, salt) => sha256Hex(String(data) + (salt || ''));
