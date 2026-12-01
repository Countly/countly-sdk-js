/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/user_agent.cy.js. One-to-one SDK mapping
// (test logic/assertions unchanged):
//
//   legacy (shim)                                       modern (ESM)
//   -------------------------------------------------   --------------------------------------------
//   Countly._internals.currentUserAgentString(ua?)      currentUserAgentString(ua?)            (adapters/browser)
//   Countly._internals.userAgentDeviceDetection(ua)     userAgentDeviceDetection(ua)           (adapters/browser)
//   Countly._internals.userAgentSearchBotDetection(ua)  userAgentSearchBotDetection(ua)        (adapters/browser)
//   Utils.currentUserAgentDataString(ua)                currentUserAgentDataString(ua)         (adapters/browser)
//   Utils.parseWindowsVersionFromPlatformVersion(v)     parseWindowsVersionFromPlatformVersion(v)
//   Utils.getUserAgentClientHints(uaData)               getUserAgentClientHints(uaData)
//
// The legacy `_internals.*` UA helpers are verbatim aliases of these browser-adapter
// functions (src/legacy/shim.js exposes them via the `userAgent` option), and
// tests/modules/Utils.js re-exports the same fns — so these are PURE-FUNCTION tests:
// import the adapter fns directly and the assertions are byte-identical. They run
// under cypress.esm.config.js's userAgent:'abcd', matching the legacy config.
//
// OMITTED — test 1 ("Check if the user agent set by the developer was recognized
// by the SDK"): it cy.visit()s a fixture HTML page and asserts the DOM attribute
// `html[data-countly-useragent]` (set only by the legacy shim at init, shim.js)
// plus button attrs. The cypress-esm harness is NON-VISIT (spec-frame, no fixture
// pages) AND the modern createClient does not stamp that attribute, so test 1 is
// harness-blocked. The 7 remaining tests fully cover the UA-parsing logic.
import { createClient } from 'countly-sdk-javascript/browser';
import {
    currentUserAgentString,
    userAgentDeviceDetection,
    userAgentSearchBotDetection,
    currentUserAgentDataString,
    parseWindowsVersionFromPlatformVersion,
    getUserAgentClientHints,
} from 'countly-sdk-javascript/adapters/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testModeEq: true,
    });
    window.__cly = client;
}

describe("User Agent tests ", () => {
    it("Check if currentUserAgentString works as intended", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // from the config file set ua value
            expect(currentUserAgentString()).to.equal("abcd");
            // we override the ua string
            expect(currentUserAgentString("123")).to.equal("123");
        });
    });
    it("Check if userAgentDeviceDetection works as intended", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // setting ua value to strings that can pass the regex test
            expect(userAgentDeviceDetection("123")).to.equal("desktop");
            expect(userAgentDeviceDetection("mobile")).to.equal("phone");
            expect(userAgentDeviceDetection("tablet")).to.equal("tablet");
        });
    });
    it("Check if userAgentSearchBotDetection works as intended", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // setting ua value to strings that can pass the regex test
            expect(userAgentSearchBotDetection("")).to.equal(false);
            expect(userAgentSearchBotDetection("123")).to.equal(false);
            expect(userAgentSearchBotDetection("Googlebot")).to.equal(true);
            expect(userAgentSearchBotDetection("Google")).to.equal(false);
            expect(userAgentSearchBotDetection("HeadlessChrome")).to.equal(true);
            expect(userAgentSearchBotDetection("Chrome-Lighthouse")).to.equal(true);
            expect(userAgentSearchBotDetection("Lighthouse")).to.equal(true);
        });
    });
    // userAgentData is not supported by all browsers yet so it is hard to test with consistency
    it("Check if currentUserAgentDataString override works", () => {
        hp.haltAndClearStorage(() => {
            expect(currentUserAgentDataString('123')).to.equal("123");
        });
    });

    it("Check if Windows platformVersion parsing works", () => {
        hp.haltAndClearStorage(() => {
            expect(parseWindowsVersionFromPlatformVersion("13.0.0")).to.equal("11");
            expect(parseWindowsVersionFromPlatformVersion("14.0.0")).to.equal("11");
            expect(parseWindowsVersionFromPlatformVersion("12.0.0")).to.equal("10");
            expect(parseWindowsVersionFromPlatformVersion("1.0.0")).to.equal("10");
            expect(parseWindowsVersionFromPlatformVersion("invalid")).to.equal(null);
            expect(parseWindowsVersionFromPlatformVersion("")).to.equal(null);
        });
    });

    it("Check if browser fields are parsed from userAgentData hints", () => {
        hp.haltAndClearStorage(() => {
            var mockUserAgentData = {
                platform: "Windows",
                brands: [{ brand: "Chromium", version: "120" }, { brand: "Google Chrome", version: "120" }],
                getHighEntropyValues: () => Promise.resolve({
                    platform: "Windows",
                    platformVersion: "14.0.0",
                    fullVersionList: [
                        { brand: "Chromium", version: "120.0.0.0" },
                        { brand: "Google Chrome", version: "120.0.6099.216" }
                    ]
                })
            };

            return getUserAgentClientHints(mockUserAgentData).then((hints) => {
                expect(hints.browserName).to.equal("Google Chrome");
                expect(hints.browserVersion).to.equal("120.0.6099.216");
                expect(hints.windowsVersion).to.equal("11");
            });
        });
    });

    it("Check if Not:A-Brand is ignored in UA-CH parsing", () => {
        hp.haltAndClearStorage(() => {
            var mockUserAgentData = {
                platform: "Windows",
                brands: [
                    { brand: "Not:A-Brand", version: "99" },
                    { brand: "Google Chrome", version: "145" },
                    { brand: "Chromium", version: "145" }
                ],
                getHighEntropyValues: () => Promise.resolve({
                    platform: "Windows",
                    platformVersion: "19.0.0",
                    fullVersionList: [
                        { brand: "Not:A-Brand", version: "99.0.0.0" },
                        { brand: "Google Chrome", version: "145.0.7632.160" },
                        { brand: "Chromium", version: "145.0.7632.160" }
                    ]
                })
            };

            return getUserAgentClientHints(mockUserAgentData).then((hints) => {
                expect(hints.browserName).to.equal("Google Chrome");
                expect(hints.browserVersion).to.equal("145.0.7632.160");
                expect(hints.windowsVersion).to.equal("11");
            });
        });
    });
});
