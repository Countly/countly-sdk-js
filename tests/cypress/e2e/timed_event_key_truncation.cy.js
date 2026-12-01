/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

// Timed-event timer keys are truncated to
// max_key_length at start AND end, so start_event(longKey) + end_event(longKey)
// resolve to the same timer and the emitted event key is truncated (legacy).
// max_key_length here is 8.
const KEY_LIMIT = 8;
const longKey = "purchase_item_flow";          // 18 chars -> truncates to "purchase"

function initMain() {
    Countly.init({
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode_eq: true,
        test_mode: true,
        debug: true,
        max_key_length: KEY_LIMIT
    });
}

describe("Timed event key truncation", () => {
    it("start_event(longKey) + end_event(longKey) emits one event with the truncated key", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.start_event(longKey);
            cy.wait(3000).then(() => {
                Countly.end_event({ key: longKey, count: 1 });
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
