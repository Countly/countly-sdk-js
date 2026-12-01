/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initMain() {
    // test_mode_eq holds the buffered event queue from the periodic heartbeat
    // fold (legacy `test_mode_eq` parity — see views.cy.js), so the recorded
    // [CLY]_view stays inspectable in the in-memory eventQ that
    // cy.fetch_local_event_queue() reads via getLocalQueues().eventQ.
    // (The previous `max_events: -1` forced an IMMEDIATE fold on every push —
    // 1 >= -1 — flushing the view out of the eventQ into the request queue,
    // so BOTH cases read 0 and the non-matching assertion failed.)
    Countly.init({
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode_eq: true,
    });
}

describe("Views ignoreList parity", () => {
    it("does not record a view whose name matches a RegExp ignoreList entry", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.track_view("/admin/secret", [/admin/]);
            cy.fetch_local_event_queue().then((eq) => {
                // No [CLY]_view event was queued for the ignored page.
                const views = eq.filter((e) => e.key === "[CLY]_view");
                expect(views.length).to.equal(0);
            });
        });
    });

    it("records a view that does not match any ignoreList entry", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.track_view("/public/home", [/admin/]);
            cy.fetch_local_event_queue().then((eq) => {
                const views = eq.filter((e) => e.key === "[CLY]_view");
                expect(views.length).to.equal(1);
                cy.check_view_event(views[0], "/public/home", undefined, false);
            });
        });
    });
});
