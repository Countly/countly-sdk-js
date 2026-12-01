/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/views_ignorelist.cy.js.
//
// The legacy spec passed the ignore list PER CALL: Countly.track_view(name, [/admin/]).
// The modern SDK instead takes an INIT-TIME set-and-forget list on the views plugin:
// views({ ignoreList: [/admin/] }) — a matched view NAME suppresses the open (a pure
// no-op, like the consent/SBS gate; it does NOT close a running view). The test logic
// + assertions are otherwise unchanged: an ignored name records 0 [CLY]_view events,
// a non-matching name records 1.
//
//   legacy                                       modern
//   ------------------------------------------   ------------------------------------------
//   Countly.init({ test_mode_eq: true })         createClient({ testMode, disableHeartbeatEventFold }).use(views({ ignoreList }))
//   Countly.track_view(name, [/admin/])          client.views.track(name)   // list is init-time
import { createClient, events, views } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,                  // hold the request queue
        disableHeartbeatEventFold: true, // == legacy test_mode_eq: keep [CLY]_view inspectable in eq
    }).use(events()).use(views({ ignoreList: [/admin/] }));
    window.__cly = client;
}

describe("Views ignoreList parity", () => {
    it("does not record a view whose name matches a RegExp ignoreList entry", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.views.track("/admin/secret");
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
            client.views.track("/public/home");
            cy.fetch_local_event_queue().then((eq) => {
                const views = eq.filter((e) => e.key === "[CLY]_view");
                expect(views.length).to.equal(1);
                cy.check_view_event(views[0], "/public/home", undefined, false);
            });
        });
    });
});
