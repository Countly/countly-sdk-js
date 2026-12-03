// Legacy compat shim for the connection_test spec ported from countly-sdk-js, which does
// `require("../../modules/ConnectionTest.js")` (resolves to tests/modules/). Gives the
// SDK's own connection test functions, which carry the countly-sdk-js names.
export {
  buildProbeUrl,
  gradeProbe,
  combineRow,
  runConnectionTest,
  batteryCapMs,
  attemptedRequests,
  probeViaFetch,
  capReport,
  CT_DETAIL,
  CT_ROWS,
  CT_PROBE_TIMEOUT,
} from '../../src/plugins/browser/connection-test/index.js';
