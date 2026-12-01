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
