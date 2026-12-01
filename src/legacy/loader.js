import { addPreInitFunctions, markPreInit, callsWaitForInit } from './pre-init.js';
import { getGlobal } from '../core/global.js';

/**
 * `countly-sdk-javascript/loader`: a small module that has the SDK's legacy
 * `Countly.*` functions and loads the SDK itself only when `init` is called,
 * so that a page can leave the SDK out of its first download. The calls made
 * before the SDK loads wait as calls made before init do. Once loaded, the
 * SDK takes over the global Countly object, so this object becomes the SDK.
 */
const keepsCalls = callsWaitForInit();
const globalObject = getGlobal();
const Countly = keepsCalls ? (globalObject.Countly = globalObject.Countly || {}) : {};
let loading = null;

addPreInitFunctions(Countly, keepsCalls);

if (typeof Countly.init !== 'function') {
  /**
   * Load the SDK, then start it with the given options; the calls made
   * before it run then, in order. Where a server renders the pages it does
   * nothing, as the SDK runs only in a page or a web worker.
   * @param {Record<string, any>} config - the options of the SDK's init
   */
  Countly.init = markPreInit((config) => {
    if (!keepsCalls) return;
    loading = loading || import('countly-sdk-javascript/legacy');
    loading.then((sdk) => {
      (sdk.default || sdk).init(config);
    }, (error) => {
      if (Countly.debug && typeof console !== 'undefined') {
        console.warn(`[Warning] [Countly] init, the SDK could not be loaded, so the calls made before init stay unsent:[${error}]`);
      }
    });
  });
}

export default Countly;
