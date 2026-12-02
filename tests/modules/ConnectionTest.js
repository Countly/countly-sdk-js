// Legacy compat shim for the connection_test spec ported from countly-sdk-js, which does
// `require("../../modules/ConnectionTest.js")` (resolves to tests/modules/). Gives the SDK's own
// probe grading under the countly-sdk-js name and argument shape.
import { gradeProbe as gradeOutcome } from '../../src/plugins/browser/connection-test/index.js';

/**
 * Grade one probe outcome given in the countly-sdk-js shape.
 * @param {{ status?: number, rejected?: boolean, timedOut?: boolean, redirected?: boolean, opaque?: boolean }} outcome
 * @param {{ strict2xx?: boolean }} [options]
 * @returns {{ ok: boolean, st: number, e?: string }}
 */
export function gradeProbe(outcome, options) {
  return gradeOutcome({ ...outcome, failed: Boolean(outcome.rejected) }, Boolean(options && options.strict2xx));
}
