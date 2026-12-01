// Type declarations for countly-sdk-javascript/loader.
import Countly from './index';

/**
 * The SDK's legacy functions, before the SDK itself loads: calls wait as they do before init, and init loads the SDK,
 * which then takes this object over. Lets a page leave the SDK out of its first download.
 */
export default Countly;
