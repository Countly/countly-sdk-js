// Legacy compat shim for cypress specs ported from countly-sdk-js, which do
// `import { SDK_NAME, SDK_VERSION } from "../../modules/Constants.js"` (this
// resolves to tests/modules/).
//
// The new unified SDK lives under `src/` and has no `modules/` tree, so this
// file re-creates the two constants those specs need. Values MUST match what
// the built legacy bundle reports (DEFAULT_CONFIG.sdkName in
// `src/core/constants.js`, and the build-injected SDK version === the
// package.json version). `sdk_info.cy.js` asserts the SDK's default
// `sdk_name()`/`sdk_version()` equal these, so a drift here fails that spec.
//
// Per project decision: the legacy build keeps the NEW unified
// identity `countly-sdk-javascript` (it is NOT overridden to the old
// `javascript_native_web`).
export const SDK_NAME = 'countly-sdk-javascript';
export const SDK_VERSION = '26.6.0';

// The web push values the push specs check, as the web-push plugin and worker/countly_sw.js use them.
export const internalEventKeyEnums = Object.freeze({
  NPS: '[CLY]_nps',
  SURVEY: '[CLY]_survey',
  STAR_RATING: '[CLY]_star_rating',
  VIEW: '[CLY]_view',
  ORIENTATION: '[CLY]_orientation',
  ACTION: '[CLY]_action',
  PUSH_ACTION: '[CLY]_push_action',
});

export const pushMessageTypes = Object.freeze({
  ACTION: 'countly_push_action',
  SUBSCRIPTION_CHANGE: 'countly_push_subscription_change',
  READY: 'countly_push_ready',
  ACK: 'countly_push_ack',
  RECEIVED: 'countly_push_received',
  CLOSED: 'countly_push_closed',
  LOG: 'countly_push_log',
  CONFIG: 'countly_push_config',
  WORKER_VERSION: 'countly_push_worker_version',
});

export const pushWorkerParams = Object.freeze({
  debug: 'cly_debug',
  persist: 'cly_persist',
});

export const pushConstants = Object.freeze({
  MAX_SEEN_ACTION_IDS: 20,
  MAX_MERGED_DEVICE_IDS: 20,
  SUBSCRIBE_TIMEOUT_MS: 30000,
  VAPID_PUBLIC_KEY_BYTE_LENGTH: 65,
  VAPID_PUBLIC_KEY_PREFIX: 4,
  TOKEN_PROVIDER: 'WEB',
  BLACKLISTED_TOKEN: 'BLACKLISTED',
  DEFAULT_SCOPE_FOLDER: 'countly-push/',
});
