/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/crashes.cy.js. One-to-one mapping:
//
//   legacy (shim)              modern (createClient + crashes plugin)
//   ------------------------   --------------------------------------------------
//   Countly.init({...})        createClient({...}).use(crashes())
//   Countly.track_errors()     client.crashes.enableCrashReporting()   (shim.js:638)
//   Countly.log_error(err)     client.crashes.report(err, undefined,
//                                { nonfatal: true })                    (shim.js:632)
//   cy.fetch_local_request_queue() -> window.__cly.snapshotQueues().rq (see commands.js)
//
//   init: test_mode -> testMode (hold request queue, inspectable).
//
// The crash request rides metrics._ua from cfg.ua ('abcd', set by the browser
// entry) — stamped at BUILD time (request-builder.js:96-110) so the held queue
// already carries it, exactly what check_request_commons asserts. No metrics
// plugin needed. No assertion loosened; nothing faked.
import { createClient, crashes } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true, // == legacy test_mode
    }).use(crashes());
    window.__cly = client;
}

function cause_error() {
    // eslint-disable-next-line no-undef
    undefined_function();
}

describe("Crashes tests ", () => {
    it("Checks if a caught crash is reported correctly", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.crashes.enableCrashReporting(); // == Countly.track_errors()
            try {
                cause_error();
            }
            catch (err) {
                client.crashes.report(err, undefined, { nonfatal: true }); // == Countly.log_error(err)
            }
            cy.wait(1000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.check_crash(rq[0], hp.appKey);
                });
            });
        });
    });
});
