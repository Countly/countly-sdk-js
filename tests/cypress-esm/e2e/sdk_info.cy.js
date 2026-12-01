/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/sdk_info.cy.js. One-to-one mapping:
//
//   legacy (shim)                modern (createClient)
//   --------------------------   ---------------------------------------
//   Countly.init({...})          createClient({...})            (no plugins needed; this
//                                                                spec only reads config)
//   Countly.sdk_name()           client.config.sdkName          (shim.js:704)
//   Countly.sdk_version()        client.config.sdkVersion       (shim.js:705)
//
//   init flags:  test_mode -> testMode ; sdk_name -> sdkName ; sdk_version -> sdkVersion
//                (shim.js:13). debug omitted (logger).
//
// Legacy passed `sdk_name: undefined` to mean "not overridden". The faithful
// modern expression of "not overridden" is to OMIT the key (passing an explicit
// `sdkName: undefined` would clobber the DEFAULT_CONFIG default). When a value IS
// given it is forwarded verbatim — so the override path is tested for real.
import { createClient } from 'countly-sdk-javascript/browser';
import { SDK_NAME, SDK_VERSION } from "../../modules/Constants.js";
var hp = require("../support/helper.js");

let client;
function initMain(name, version) {
    const cfg = {
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true, // == legacy test_mode
    };
    if (name !== undefined) cfg.sdkName = name;
    if (version !== undefined) cfg.sdkVersion = version;
    client = createClient(cfg);
    window.__cly = client;
}

describe("SDK name and version methods", () => {
    it("sdk_name and sdk_version return default values when not overridden", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, undefined);
            const name = client.config.sdkName;
            const version = client.config.sdkVersion;
            expect(name).to.equal(SDK_NAME);
            expect(version).to.equal(SDK_VERSION);
        });
    });

    it("sdk_name and sdk_version return overridden values", () => {
        hp.haltAndClearStorage(() => {
            initMain("custom_sdk_name", "1.2.3");
            const name = client.config.sdkName;
            const version = client.config.sdkVersion;
            expect(name).to.equal("custom_sdk_name");
            expect(version).to.equal("1.2.3");
        });
    });
});
