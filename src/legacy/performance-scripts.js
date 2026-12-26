import { sdkSetInterval, sdkClearInterval } from '../core/zone-free.js';

const PLUGIN_FOLDER = 'https://cdn.jsdelivr.net/npm/countly-sdk-web@latest/plugin/boomerang/';
const CHECK_MS = 50;
const WAIT_MS = 1500;

/**
 * Load BoomerangJS and the Countly plugin for it, which adds the
 * `track_performance` call to the instances, and go on once both have
 * loaded, or without them after 1.5 seconds.
 * @param {{ customSourceBoomerang?: string, customSourceCountlyBoomerang?: string }} sources
 *   the site's own addresses of the two scripts
 * @param {(loaded: boolean) => void} done - called once
 */
export function loadPerformanceScripts(sources, done) {
  let missing = 2;
  const add = (src) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = src;
    script.setAttribute('data-cly-apm', '1');
    script.onload = () => { missing--; };
    (document.head || document.documentElement).appendChild(script);
  };
  add(sources.customSourceBoomerang || `${PLUGIN_FOLDER}boomerang.min.js`);
  add(sources.customSourceCountlyBoomerang || `${PLUGIN_FOLDER}countly_boomerang.js`);
  let waited = 0;
  const timer = sdkSetInterval(() => {
    waited += CHECK_MS;
    if (missing > 0 && waited < WAIT_MS) return;
    sdkClearInterval(timer);
    done(missing === 0);
  }, CHECK_MS);
}
