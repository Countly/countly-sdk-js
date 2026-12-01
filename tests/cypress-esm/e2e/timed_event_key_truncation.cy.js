/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/timed_event_key_truncation.cy.js.
// start_event(longKey)+end_event(longKey) resolve to the same timer and emit
// the TRUNCATED key. The modern events plugin truncates timed-event keys via
// truncKey reading behaviorSettings 'lkl' (events/index.js:23,36,209).
//
//   max_key_length: 8        ->  behaviorSettings: { c: { lkl: 8 } }
//   start_event / end_event  ->  client.events.startEvent / endEvent
import { createClient, events } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const KEY_LIMIT = 8;
const longKey = "purchase_item_flow";          // 18 chars -> truncates to "purchase"

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        disableHeartbeatEventFold: true,
        behaviorSettings: { c: { lkl: KEY_LIMIT } },   // legacy max_key_length: 8
    }).use(events());
    window.__cly = client;
}

describe("Timed event key truncation", () => {
    it("start_event(longKey) + end_event(longKey) emits one event with the truncated key", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.startEvent(longKey);
            cy.wait(3000).then(() => {
                client.events.endEvent({ key: longKey, count: 1 });
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(1);
                    expect(eq[0].key).to.equal(longKey.substring(0, KEY_LIMIT));
                    expect(eq[0].key.length).to.equal(KEY_LIMIT);
                    expect(eq[0].dur).to.be.within(3, 4);
                });
            });
        });
    });
});
