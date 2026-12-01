/* eslint-disable require-jsdoc */
var hp = require("../support/helper");
// The legacy shim's track_sessions() wires window activity
// listeners (mousemove/click/keydown/scroll, passive, >=1s debounce) that call
// client.sessions.recordActivity(), keeping the session alive on user input.
// This spec exercises the SHIM SURFACE end-to-end in the built legacy UMD.
const app_key = hp.appKey; // "TEST_APP_KEY" — matches the fixture's init

describe("parity: track_sessions activity listeners", () => {
    it("window activity invokes recordActivity() and keeps the session active", () => {
        // session_test_auto.html inits with device_id:auto + test_mode and calls
        // Countly.track_sessions() on load (begin_session + activity listeners).
        cy.visit("./tests/cypress/fixtures/session_test_auto.html?use_session_cookie=true")
            .wait(2000);

        cy.window({ log: false }).then((win) => {
            const client = win.Countly.i[app_key];
            expect(client, "live legacy instance").to.exist;
            expect(client.sessions.isActive(), "session active after track_sessions").to.equal(true);
            // Spy on the live recordActivity to observe activity-driven re-arms.
            cy.spy(client.sessions, "recordActivity").as("recordActivity");
        });

        // First activity records immediately (debounce window is open at start).
        cy.window({ log: false }).then((win) => {
            win.dispatchEvent(new win.Event("mousemove"));
        });
        cy.get("@recordActivity").should("have.callCount", 1);

        // A second event >1s later re-opens the debounce and records again.
        cy.wait(1100).then(() => {
            cy.window({ log: false }).then((win) => {
                win.dispatchEvent(new win.Event("keydown"));
            });
        });
        cy.get("@recordActivity").should("have.callCount", 2);

        // The session remains active throughout (activity keeps it alive).
        cy.window({ log: false }).then((win) => {
            const client = win.Countly.i[app_key];
            expect(client.sessions.isActive(), "session still active after activity").to.equal(true);
        });
    });
});
