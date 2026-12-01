/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/parity_opt_out.cy.js. opt-out/opt-in.
//
//   Countly.opt_out()        client.optOut()      (client.js:536-538)
//   Countly.opt_in()         client.optIn()
//   Countly.ignore_visitor   client.isOptedOut  (legacy ignore_visitor property)
//   Countly.add_event(o)     client.events.track(o)
//
// Opt-out persists to countly:<appKey>:optout and re-applies on the next
// construction via consent.rehydrate() (consent.js). Storage = localStorage
// (browser-entry default, spec-frame), cleared between tests by
// haltAndClearStorage; reinitNoClear preserves it to simulate a reload.
import { createClient, events } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        disableHeartbeatEventFold: true,
    }).use(events());
    window.__cly = client;
}

// Re-init WITHOUT clearing storage (reload): the new client's consent.rehydrate()
// re-reads the persisted optout flag. halt() stops the prior client; storage kept.
function reinitNoClear() {
    if (typeof window !== 'undefined' && window.__cly && typeof window.__cly.halt === 'function') {
        window.__cly.halt();
    }
    cy.wait(100).then(() => {
        initMain();
        cy.wrap(client.ready, { log: false });   // let rehydrate() settle (reads optout)
    });
}

const eventObj = {
    key: "buy",
    count: 1,
    segmentation: { app_version: "1.0" }
};

describe("opt_out / opt_in parity", () => {
    it("opt_out blocks add_event from reaching the event queue", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.optOut();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
        });
    });

    it("isOptedOut reflects opt_out / opt_in state", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            expect(client.isOptedOut).to.equal(false);
            client.optOut();
            expect(client.isOptedOut).to.equal(true);
            client.optIn();
            expect(client.isOptedOut).to.equal(false);
        });
    });

    it("opt_out persists across a re-init (reload) and still blocks add_event", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.optOut();
        });
        reinitNoClear();
        cy.wait(100).then(() => {
            expect(client.isOptedOut).to.equal(true);
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
        });
    });

    it("opt_in after opt_out restores add_event tracking", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.optOut();
            client.optIn();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                expect(eq[0].key).to.equal("buy");
            });
        });
    });
});
