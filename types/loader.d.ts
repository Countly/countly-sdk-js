/// <reference path="./countly-sdk-web.d.ts" />
import Countly from "countly-sdk-web";

/** What the SDK adds to the loader's object only once it has loaded */
type LoadedLater = "DeviceIdType" | "getViewName" | "getViewUrl" | "getSearchQuery" | "features";

/**
 * The SDK's functions, before the SDK itself loads: calls wait as they do before init, and init loads the SDK, which
 * then takes this object over. Lets a page leave the SDK out of its first download. Until the SDK has loaded,
 * DeviceIdType, getViewName, getViewUrl, getSearchQuery and features are missing, and init returns nothing.
 */
declare const CountlyLoader: Omit<typeof Countly, LoadedLater | "init"> & Partial<Pick<typeof Countly, LoadedLater>> & {
  init(config?: Countly.InitConfig): void;
};
export default CountlyLoader;
