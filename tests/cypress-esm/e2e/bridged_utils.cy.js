/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/bridged_utils.cy.js. Asserts custom /
// default sdk_name + sdk_version land on the REQUEST envelope.
//
//   Countly.init({sdk_name,sdk_version})  createClient({sdkName,sdkVersion})
//   hp.events()                           hp.events(client)  (tracks the 7-event array)
//   cy.fetch_local_request_queue()        snapshotQueues().rq -> toWireShape
//
// NOTE: legacy used test_mode (NOT test_mode_eq), so its heartbeat folds the
// buffered events into ONE /i request. The modern core has no immediate fold
// tick, so we fold explicitly with client.flush() (the request stays in the
// held queue under testMode) before reading rq. sdk_name/sdk_version are
// request-level fields (not on the in-memory events), so we must read rq.
import { createClient, events } from 'countly-sdk-javascript/browser';
import { SDK_NAME, SDK_VERSION } from "../../modules/Constants.js";
var hp = require("../support/helper");

let client;
function initMain(name, version) {
    const cfg = { appKey: "TEST_APP_KEY", url: "https://your.domain.count.ly", testMode: true };
    if (name !== undefined) cfg.sdkName = name;
    if (version !== undefined) cfg.sdkVersion = version;
    client = createClient(cfg).use(events());
    window.__cly = client;
}

describe("Bridged SDK Utilities Tests", () => {
    it("Check if we can override sdk name and version successful", () => {
        hp.haltAndClearStorage(() => {
            initMain('javascript_gtm_web', '24.0.0');
            hp.events(client);
            cy.wrap(client.flush(), { log: false }).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq).to.have.length(1);
                    expect(rq[0].sdk_name).to.equal("javascript_gtm_web");
                    expect(rq[0].sdk_version).to.equal("24.0.0");
                });
            });
        });
    });
    it("Check if SDK uses default values if SDK name and version was not overriden", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, undefined);
            hp.events(client);
            cy.wrap(client.flush(), { log: false }).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq).to.have.length(1);
                    expect(rq[0].sdk_name).to.equal(SDK_NAME);
                    expect(rq[0].sdk_version).to.equal(SDK_VERSION);
                });
            });
        });
    });
});
