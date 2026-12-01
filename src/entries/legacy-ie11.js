// IE11 entry — polyfills FIRST, then the legacy SDK.
//
// This entry exists only so the ./legacy-ie11 bundle can inject the runtime
// polyfills IE11 needs WITHOUT bloating the modern legacy builds (which import
// src/legacy/index.js directly and run on browsers with native fetch/Promise).
//
//  - core-js (Promise, Symbol, Set, Map, Object.assign, globalThis, ...) is
//    injected by @babel/preset-env useBuiltIns:'usage' during the ie11() build.
//  - whatwg-fetch installs window.fetch (the transport is fetch-based; core-js
//    does NOT polyfill fetch). It depends on a global Promise, so it must load
//    AFTER core-js's Promise polyfill — import order below guarantees the
//    polyfill imports evaluate before the SDK body.
//
// Imported for side effects only; whatwg-fetch is a no-op when a native fetch
// already exists (modern browsers loading this bundle are unaffected).
import 'whatwg-fetch';

import Countly from '../legacy/index.js';

export default Countly;
