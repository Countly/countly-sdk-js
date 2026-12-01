/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/consents.cy.js. One-to-one mapping:
//
//   legacy (shim)                  modern (createClient + events plugin)
//   ----------------------------   ----------------------------------------------
//   Countly.init({...})            createClient({...}).use(events())
//   require_consent: c             requireConsent: c        (shim.js:11)
//   device_id: "..."               deviceId: "..."          (shim.js:9)
//   test_mode / test_mode_eq       testMode / disableHeartbeatEventFold
//   Countly.add_consent([f])       client.giveConsent([f])  (shim.js:710 -> giveConsent)
//   Countly.change_id(id, merge)   client.changeDeviceID(id, { merge })  (shim.js:639-670)
//   hp.events()                    hp.events(client)
//   cy.fetch_local_event_queue()   -> window.__cly.snapshotQueues().eq
//
// Only .use(events()) is needed: internal [CLY]_* event gating is decided by the
// events plugin's INTERNAL_KEY_CONSENT map against the CORE consent manager
// (events/index.js:5-12,55-71) — NOT by whether sessions/views/etc. are installed.
// The non-merge consent reset (test 5) is core (client.js:282, gated on
// requireConsent===true). Nothing faked; consent_check copied verbatim.
import { createClient, events } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper.js");

let client;
function initMain(consent) {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        requireConsent: consent,
        deviceId: "György Ligeti",
        testMode: true,
        disableHeartbeatEventFold: true,
    }).use(events());
    window.__cly = client;
}

/**
 * Checks a queue object for valid/correct values/limits during consent tests.
 * Copied VERBATIM from tests/cypress/e2e/consents.cy.js.
 * @param {Array} eq - events queue
 * @param {Array} eventArr - events array for the events to test
 * @param {boolean} custom - custom event check
 * @param {boolean} internalOnly - internal event check
 */
function consent_check(eq, eventArr, custom, internalOnly) {
    var i = 0;
    var b = i;
    var len = eventArr.length;
    if (custom) {
        len = 0;
    }
    if (internalOnly) {
        b = i + 1;
        len = eventArr.length - 1;
    }
    while (i < len) {
        expect(eq[i].key).to.equal(eventArr[b].key);
        expect(eq[i].count).to.equal(eventArr[b].count);
        expect(eq[i].segmentation[eventArr[b].count]).to.equal(eventArr[b].segmentation[eventArr[b].count]);
        i++;
        b++;
    }
}

// tests
describe("Consent tests", () => {
    it("Only custom event should be sent to the queue", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);
            client.giveConsent(["events"]);
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                consent_check(eq, hp.eventArray, true);
            });
        });
    });
    it("All but custom event should be sent to the queue", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);
            client.giveConsent(["sessions", "views", "users", "star-rating", "apm", "feedback", "push", "clicks"]);
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(6);
                consent_check(eq, hp.eventArray, false, true);
            });
        });
    });
    it("All consents given and all events should be recorded", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);
            client.giveConsent(["sessions", "views", "users", "star-rating", "apm", "feedback", "events", "push", "clicks"]);
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(7);
                consent_check(eq, hp.eventArray, false, false);
            });
        });
    });
    it("No consent required and all events should be recorded", () => {
        hp.haltAndClearStorage(() => {
            initMain(false);
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(7);
                consent_check(eq, hp.eventArray, false, false);
            });
        });
    });
    it("Non-merge ID change should reset all consents", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);
            client.giveConsent(["sessions", "views", "users", "star-rating", "apm", "feedback", "push", "clicks"]);
            client.changeDeviceID("Richard Wagner II", { merge: false });
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
        });
    });
    it("Merge ID change should not reset consents", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);
            client.giveConsent(["sessions", "views", "users", "star-rating", "apm", "feedback", "push", "clicks"]);
            client.changeDeviceID("Richard Wagner the second", { merge: true });
            hp.events(client);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(6);
                consent_check(eq, hp.eventArray, false, true);
            });
        });
    });
});
