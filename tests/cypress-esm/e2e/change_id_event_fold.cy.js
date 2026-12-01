/* eslint-disable require-jsdoc */
//
// Regression test for the non-merge change_id event-fold fix.
// Confirms the modern createClient API now matches the legacy shim: a NON-merge
// device-id change folds any buffered events under the OLD id BEFORE the swap
// (events tracked under the old identity ship attributed to the old id), then the
// non-merge restart begins a fresh session under the NEW id. Mirrors the legacy
// device_id.cy.js "Default behavior, change_id, no merge" assertions (r2 =
// [events(old), begin_session(new)]).
//
// Before the fix the buffered event lingered in the event buffer and shipped under
// the NEW id (mis-attribution the shim hid by folding shim-side); see
// [[shim-hidden-divergences-userdata-changeid]].
import { createClient, events, sessions } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper.js");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        deviceId: "old_id",
        testMode: true,        // hold the request queue (inspectable)
        testModeEq: true,      // hold the heartbeat event-fold so the event stays buffered
        disableSBSUpdates: true,
    }).use(events()).use(sessions());
    window.__cly = client;
}

describe("Non-merge change_id event fold (divergence fix)", () => {
    it("folds buffered events under the OLD id before a non-merge change", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track({ key: "evt_before_change", count: 1 });
            cy.fetch_local_request_queue().then((r1) => {
                // testModeEq holds the heartbeat fold → the event is buffered, not queued.
                expect(r1.length).to.equal(0);
                client.changeDeviceID("new_id", { merge: false });
                cy.fetch_local_event_queue().then((eq) => {
                    cy.fetch_local_request_queue().then((r2) => {
                        // The buffered event folded into the request queue under the OLD id.
                        expect(eq.length).to.equal(0);
                        const evReq = r2.find((r) => r.events !== undefined);
                        expect(evReq, "events request present").to.not.be.undefined;
                        expect(JSON.parse(evReq.events)[0].key).to.equal("evt_before_change");
                        expect(evReq.device_id).to.equal("old_id");
                        // The non-merge restart begins a fresh session under the NEW id.
                        const beginReq = r2.find((r) => Number(r.begin_session) === 1);
                        expect(beginReq, "begin_session present").to.not.be.undefined;
                        expect(beginReq.device_id).to.equal("new_id");
                    });
                });
            });
        });
    });
});
