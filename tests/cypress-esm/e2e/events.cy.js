/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/events.cy.js. Drives createClient()
// directly (no legacy shim). One-to-one API mapping:
//
//   legacy (shim)                 modern (createClient + events plugin)
//   ---------------------------   ------------------------------------------
//   Countly.init({...})           createClient({...}).use(events())
//   Countly.add_event(o)          client.events.track(o)
//   Countly.start_event(k)        client.events.startEvent(k)
//   Countly.end_event(o)          client.events.endEvent(o)
//   Countly.cancel_event(k)       client.events.cancelEvent(k)   // returns boolean
//   cy.fetch_local_event_queue()  -> window.__cly.snapshotQueues().eq (see commands.js)
//
//   init flags — FAITHFUL 1:1 map to the legacy init, no extra knobs:
//     test_mode: true        -> testMode: true (core flag: request queue accumulates,
//                               never drains, stays inspectable; direct HC/SBS still fire)
//     test_mode_eq: true     -> disableHeartbeatEventFold: true (periodic heartbeat must
//                               NOT fold buffered events out of `eq`; see heartbeat-event-fold.test.js)
//     session_update: 3      -> omitted (no sessions plugin here, so it is inert)
//     debug: true            -> omitted (logger config; irrelevant to the assertions)
//
//   The HC/SBS direct requests that testMode lets fire are absorbed hermetically by a
//   cy.intercept in support/index.js (the same wire the legacy test let fail against
//   the fake domain) — so NO transport/storage/heartbeat/botDetection overrides are
//   needed. Storage falls back to localStorage (legacy parity), cleared per-test.
//
// No assertion is loosened and no behaviour is faked — if the modern SDK's event
// logic differs from the shim's, the test fails, and that failure is the signal.
import { createClient, events } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,                  // == legacy test_mode    (hold request queue, inspectable)
        disableHeartbeatEventFold: true, // == legacy test_mode_eq (hold the event buffer)
    }).use(events());
    // Expose the instance for the fetch_local_event_queue command + the
    // haltAndClearStorage reset (the modern SDK has no global).
    window.__cly = client;
}
// an event object to use
const eventObj = {
    key: "in_app_purchase",
    count: 3,
    sum: 2.97,
    dur: 1000,
    segmentation: {
        app_version: "1.0",
        country: "Tahiti"
    }
};
// a timed event object
const timedEventObj = {
    key: "timed",
    count: 1,
    segmentation: {
        app_version: "1.0",
        country: "Tahiti"
    }
};

const longStringName = "LongStringNameLongStringNameLongStringNameLongStringNameLongStringNameLongStringNameLongStringNameLongStringName";

// a timed event object with long string key
const timedEventObjLong = {
    key: longStringName,
    count: 1,
    segmentation: {
        app_version: "1.0",
        country: "Tahiti"
    }
};

describe("Events tests ", () => {
    it("Checks if adding events works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_event(eq[0], eventObj, undefined, false);
            });
        });
    });
    it("Checks if timed events works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent("timed");
            // wait for a while
            cy.wait(3000).then(() => {
                cy.fetch_local_event_queue().then((eq) => {
                    // there should be nothing in the queue
                    expect(eq.length).to.equal(0);
                });
                cy.wait(1000).then(() => {
                    // end the event and check duration
                    client.events.endEvent(timedEventObj);
                    cy.fetch_local_event_queue().then((eq) => {
                        expect(eq.length).to.equal(1);
                        // we waited 3000 milliseconds so duration must be 3 to 4
                        cy.check_event(eq[0], timedEventObj, 4, false);
                    });
                });
            });
        });
    });
    it("Checks if timed events works with long string", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent(longStringName);
            // wait for a while
            cy.wait(3000).then(() => {
                cy.fetch_local_event_queue().then((eq) => {
                    // there should be nothing in the queue
                    expect(eq.length).to.equal(0);
                });
                cy.wait(1000).then(() => {
                    // end the event and check duration
                    client.events.endEvent(timedEventObjLong);
                    cy.fetch_local_event_queue().then((eq) => {
                        expect(eq.length).to.equal(1);
                        // we waited 3000 milliseconds so duration must be 3 to 4
                        cy.check_event(eq[0], timedEventObjLong, 4, false);
                    });
                });
            });
        });
    });
    it("Checks if canceling timed events works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent("timed");
            // wait for a while
            cy.wait(1000).then(() => {
                const didCancel = client.events.cancelEvent("timed");
                expect(didCancel).to.be.true;
                client.events.endEvent(timedEventObj);
                cy.fetch_local_event_queue().then((eq) => {
                    // queue should be empty and end_event should not create an event
                    expect(eq.length).to.equal(0);
                });
            });
        });
    });
    it("Checks if canceling timed events works with long string key", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent(longStringName);
            // wait for a while
            cy.wait(1000).then(() => {
                const didCancel = client.events.cancelEvent(longStringName);
                expect(didCancel).to.be.true;
                client.events.endEvent(timedEventObjLong);
                cy.fetch_local_event_queue().then((eq) => {
                    // queue should be empty and end_event should not create an event
                    expect(eq.length).to.equal(0);
                });
            });
        });
    });
    it("Checks if canceling timed events with wrong key does nothing", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent("timed");
            // wait for a while
            cy.wait(3000).then(() => {
                const didCancel = client.events.cancelEvent("false_key");
                expect(didCancel).to.be.false; // did not cancel as the key was wrong
                client.events.endEvent(timedEventObj);
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(1);
                    // we waited 3000 milliseconds so duration must be 3 to 4
                    cy.check_event(eq[0], timedEventObj, 3, false);
                });
            });
        });
    });
    it("Checks if canceling timed events with empty key does nothing", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent("timed");
            // wait for a while
            cy.wait(3000).then(() => {
                const didCancel = client.events.cancelEvent();
                expect(didCancel).to.be.false; // did not cancel as the key was wrong
                client.events.endEvent(timedEventObj);
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(1);
                    // we waited 3000 milliseconds so duration must be 3 to 4
                    cy.check_event(eq[0], timedEventObj, 3, false);
                });
            });
        });
    });
    it("Checks if canceling non existent timed events with false key does nothing", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent();
            // wait for a while
            cy.wait(3000).then(() => {
                const didCancel = client.events.cancelEvent("false_key");
                expect(didCancel).to.be.false; // did not cancel as the key was wrong
                client.events.endEvent();
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(0);
                });
            });
        });
    });
    it("Checks if canceling timed events with wrong key does nothing with Long string key", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // start the timer
            client.events.startEvent(longStringName);
            // wait for a while
            cy.wait(3000).then(() => {
                const didCancel = client.events.cancelEvent("false_key");
                expect(didCancel).to.be.false; // did not cancel as the key was wrong
                client.events.endEvent(timedEventObjLong);
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(1);
                    // we waited 3000 milliseconds so duration must be 3 to 4
                    cy.check_event(eq[0], timedEventObjLong, 3, false);
                });
            });
        });
    });
});
