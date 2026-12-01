/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initMain() {
    Countly.init({
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true,
        test_mode_eq: true,
        debug: true
    });
}

// Re-init WITHOUT clearing storage — simulates a page reload: buildClient
// re-reads the persisted countly:<appKey>:optout flag and re-applies opt-out
// at construction. (halt() stops the prior client; storage is preserved.)
function reinitNoClear() {
    if (Countly.halt !== undefined) {
        Countly.halt();
        Countly._internals.closeContent();
    }
    cy.wait(100).then(() => {
        initMain();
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
            Countly.opt_out();
            Countly.add_event(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
        });
    });

    it("Countly.ignore_visitor reflects opt_out / opt_in state", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            expect(Countly.ignore_visitor).to.equal(false);
            Countly.opt_out();
            expect(Countly.ignore_visitor).to.equal(true);
            Countly.opt_in();
            expect(Countly.ignore_visitor).to.equal(false);
        });
    });

    it("opt_out persists across a re-init (reload) and still blocks add_event", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.opt_out();
        });
        // Re-init the SAME app key without clearing storage — the persisted
        // optout flag must re-apply at construction.
        reinitNoClear();
        cy.wait(100).then(() => {
            expect(Countly.ignore_visitor).to.equal(true);
            Countly.add_event(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
        });
    });

    it("opt_in after opt_out restores add_event tracking", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.opt_out();
            Countly.opt_in();
            Countly.add_event(eventObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                expect(eq[0].key).to.equal("buy");
            });
        });
    });
});
