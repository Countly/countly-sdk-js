/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/device_id.cy.js. One-to-one SDK mapping
// (test logic/assertions unchanged):
//
//   legacy (shim)                          modern (createClient + plugins)
//   ------------------------------------   --------------------------------------------
//   Countly.init({...})                    createClient({...}).use(events()).use(sessions({ sessionCookie: true }))
//   app_key / url / device_id              appKey / url / deviceId                (shim CONFIG_FIELD_MAP)
//   test_mode: rq                          testMode: rq      (hold the request queue)
//   test_mode_eq: eq                       testModeEq: eq    (hold the heartbeat event-fold)
//   clear_stored_id: clear                 clearStoredID: clear                   (shim.js:64)
//   getSearchQuery: fn                     getSearchQuery: fn (passes through — shim.js:78)
//   offline_mode: offline                  offlineMode: offline                   (shim.js:40)
//   debug: true                            (logging only — dropped, not asserted)
//   Countly.begin_session()                client.sessions.begin()                (shim.js:577)
//   Countly.add_event(e)                   client.events.track(e)
//   Countly.halt()                         client.halt()                          (preserves the buffered eq across re-init)
//   Countly.change_id(id, true)            client.changeDeviceID(id, { merge: true })
//   Countly.change_id(id)                  client.changeDeviceID(id, { merge: false })  (single-arg legacy = non-merge)
//   Countly.get_device_id()                client.deviceId                        (public getter, client.js:549)
//   cy.fetch_from_storage(_, "cly_session")  -> window.localStorage `countly:<appKey>:cly_session`
//
// Session-cookie note: the `cly_session` cookie is OPT-IN in the modern build
// (sessions plugin `opts.sessionCookie === true`); the legacy shim turns it on
// via `use_session_cookie` default-true (legacy/index.js:273), so the faithful
// port passes `sessions({ sessionCookie: true })`.
//
// Cross-init note: legacy re-init retargets the global `Countly`; the modern SDK
// has no global, so initMain rebuilds `client` and re-stashes window.__cly. The
// second createClient rehydrates the device id / session cookie / event queue
// from the SPEC-FRAME storage that the first client persisted before halt() —
// the same "halt preserves state" contract the legacy spec relies on.
import { createClient, events, sessions, DeviceIdType } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain(deviceId, offline, searchQuery, clear, rq, eq) {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        deviceId: deviceId,
        testMode: rq,
        testModeEq: eq,
        clearStoredID: clear,
        getSearchQuery: function() {
            return searchQuery;
        },
        offlineMode: offline,
    }).use(events()).use(sessions({ sessionCookie: true }));
    window.__cly = client;
}

const event = {
    key: "buttonClick",
    segmentation: {
        id: "id"
    }
};

// ====================================
// Session cookie checks: We check situations where the session cookie is updated/erased
// ====================================

describe("Device ID init tests for session cookies", ()=>{
    // situations that keeps the session cookie
    it("Default behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false);
            client.sessions.begin();
            cy.fetch_from_storage(undefined, "cly_session").then((c1) => {
                cy.log("session cookie: " + c1);
                const cookie1 = c1;
                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false);
                    cy.fetch_from_storage(undefined, "cly_session").then((c2) => {
                        cy.log("session cookie: " + c2);
                        const cookie2 = c2;
                        assert.equal(cookie1, cookie2);
                    });
                });
            });
        });
    });
    it("Default behavior, change_id, merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false);
            client.sessions.begin();
            cy.fetch_from_storage(undefined, "cly_session").then((c1) => {
                cy.log("session cookie: " + c1);
                const cookie1 = c1;
                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false);
                    client.changeDeviceID("new_id", { merge: true });
                    cy.fetch_from_storage(undefined, "cly_session").then((c2) => {
                        cy.log("session cookie: " + c2);
                        const cookie2 = c2;
                        assert.equal(cookie1, cookie2);
                    });
                });
            });
        });
    });

    // situations that changes the session cookie
    it("Default behavior, change_id, no merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false);
            client.sessions.begin();
            cy.fetch_from_storage(undefined, "cly_session").then((c1) => {
                cy.log("session cookie: " + c1);
                const cookie1 = c1;
                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false);
                    client.changeDeviceID("new_id", { merge: false });
                    cy.fetch_from_storage(undefined, "cly_session").then((c2) => {
                        cy.log("session cookie: " + c2);
                        const cookie2 = c2;
                        assert.notEqual(cookie1, cookie2);
                    });
                });
            });
        });
    });
    it("Clear storage behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false);
            client.sessions.begin();
            cy.fetch_from_storage(undefined, "cly_session").then((c1) => {
                cy.log("session cookie: " + c1);
                const cookie1 = c1;
                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, true); // clear stored id
                    cy.fetch_from_storage(undefined, "cly_session").then((c2) => {
                        cy.log("session cookie: " + c2);
                        const cookie2 = c2;
                        assert.notEqual(cookie1, cookie2);
                    });
                });
            });
        });
    });
});

// ====================================
// Event queue checks : We block the event queue processing to observe if internal event queue flushing works.
// ====================================

describe("Device ID init tests for event flushing", ()=>{
    // situations where the event queue is kept (no flushing should happen)
    it("Default behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, undefined, true);
            client.events.track(event);
            cy.fetch_local_event_queue().then((e1) => {
                cy.log("event queue: " + e1);
                const event1 = e1;

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, undefined, true);
                    cy.fetch_local_event_queue().then((e2) => {
                        cy.log("event queue: " + e2);
                        const event2 = e2;
                        assert.deepEqual(event1, event2);
                    });
                });
            });
        });
    });
    it("Default behavior, change_id, merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, undefined, true);
            client.events.track(event);
            cy.fetch_local_event_queue().then((e1) => {
                cy.log("event queue: " + e1);
                const event1 = e1;

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, undefined, true);
                    client.changeDeviceID("new_id", { merge: true });
                    cy.fetch_local_event_queue().then((e2) => {
                        cy.log("event queue: " + e2);
                        const event2 = e2;
                        assert.deepEqual(event1, event2);
                    });
                });
            });
        });
    });

    // situations where the event queue is cleared/flushed.
    it("Default behavior, change_id, no merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, undefined, true);
            client.events.track(event);
            cy.fetch_local_event_queue().then((e1) => {
                cy.log("event queue: " + e1);
                const event1 = e1;

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, undefined, true);
                    client.changeDeviceID("new_id", { merge: false });
                    cy.fetch_local_event_queue().then((e2) => {
                        cy.log("event queue: " + e2);
                        const event2 = e2;
                        assert.notDeepEqual(event1, event2);
                    });
                });
            });
        });
    });
    it("Clear storage behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, undefined, true);
            client.events.track(event);
            cy.fetch_local_event_queue().then((e1) => {
                cy.log("event queue: " + e1);
                const event1 = e1;

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, true, undefined, true);
                    cy.wait(1000).then(() => {
                        cy.fetch_local_event_queue().then((e2) => {
                            cy.log("event queue: " + e2);
                            const event2 = e2;
                            assert.notDeepEqual(event1, event2);
                        });
                    });
                });
            });
        });
    });
});

// ====================================
// Request queue checks: Situations where both event queue and request queue processes are stopped to observe if internal event queue flushing works
// ====================================

describe("Device ID init tests for request state", ()=>{
    it("Default behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, true, true);
            client.events.track(event);
            cy.fetch_local_request_queue().then((r1) => {
                cy.log("request queue: " + r1);
                const req1 = r1;
                assert.equal(r1.length, 0);

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, true, true);
                    cy.fetch_local_request_queue().then((r2) => {
                        cy.log("request queue: " + r2);
                        const req2 = r2;
                        assert.equal(r2.length, 0);
                        assert.deepEqual(req1, req2);
                    });
                });
            });
        });
    });
    it("Default behavior, change_id, merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, true, true);
            client.events.track(event);
            cy.fetch_local_request_queue().then((r1) => {
                cy.log("request queue: " + r1);
                const req1 = r1;
                assert.equal(r1.length, 0);

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, true, true);
                    client.changeDeviceID("new_id", { merge: true });
                    cy.fetch_local_request_queue().then((r2) => {
                        cy.log("request queue: " + r2);
                        const req2 = r2;
                        expect(r2[0].old_device_id).to.be.ok;
                        assert.notDeepEqual(req1, req2);
                    });
                });
            });
        });
    });
    it("Default behavior, change_id, no merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, true, true);
            client.events.track(event);
            cy.fetch_local_request_queue().then((r1) => {
                cy.log("request queue: " + r1);
                const req1 = r1;
                assert.equal(r1.length, 0);

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, false, true, true);
                    client.changeDeviceID("new_id", { merge: false });
                    cy.fetch_local_request_queue().then((r2) => {
                        cy.log("request queue: " + r2);
                        const req2 = r2;
                        assert.equal(r2.length, 2);
                        expect(r2[0].events).to.be.ok;
                        expect(r2[1].begin_session).to.be.ok;
                        assert.notDeepEqual(req1, req2);
                    });
                });
            });
        });
    });
    it("Clear storage behavior", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined, false, true, true);
            client.events.track(event);
            cy.fetch_local_request_queue().then((r1) => {
                cy.log("request queue: " + r1);
                const req1 = r1;
                assert.equal(r1.length, 0);

                client.halt();
                cy.wait(1000).then(() => {
                    initMain(undefined, false, undefined, true, true, true);
                    cy.fetch_local_request_queue().then((r2) => {
                        cy.log("request queue: " + r2);
                        const req2 = r2;
                        assert.notDeepEqual(req1, req2);
                    });
                });
            });
        });
    });
    it("Start with a long numerical device ID", () => {
        hp.haltAndClearStorage(() => {
            // Legacy seeded the raw stored id under `${appKey}/cly_id`. The modern
            // core persists a JSON {id,type} state under `countly:${appKey}:deviceId`
            // (device-id.js storageKey) and adopts it synchronously at init
            // (initialDeviceState, device-id.js:74-93). Faithful translation of the
            // storage seed — a pre-stored id is adopted; the assertion is unchanged.
            localStorage.setItem("countly:TEST_APP_KEY:deviceId", JSON.stringify({ id: "12345678901234567890123456789012345678901234567890123456789012345678901234567890", type: DeviceIdType.DEVELOPER_SUPPLIED }));
            initMain(undefined, false, undefined, false, true, true);
            expect(client.deviceId).to.equal("12345678901234567890123456789012345678901234567890123456789012345678901234567890");
        });
    });
});
