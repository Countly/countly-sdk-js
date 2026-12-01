/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/device_id_change.cy.js. One-to-one SDK
// mapping (test logic/assertions unchanged):
//
//   legacy (shim)                       modern (createClient + plugins)
//   ---------------------------------   --------------------------------------------
//   Countly.init({...})                 createClient({...}).use(events()).use(users()).use(sessions())
//   test_mode / offline_mode            testMode / offline                 (shim.js:39-40)
//   device_id: "..."                    deviceId: "..."                    (shim.js:9)
//   Countly.add_event(e)                client.events.track(e)
//   Countly.user_details(d)             client.users.set(d)
//   Countly.enable_offline_mode()       client.enableOfflineMode()
//   Countly.disable_offline_mode(id?)   client.disableOfflineMode(id?)
//   Countly.change_id(id, merge)        client.changeDeviceID(id, { merge })   (shim.js:639)
//   Countly.set_id(id)                  client.setID(id)                       (shim.js:671 / device-id.js:337 auto merge/non-merge routing)
//   cy.fetch_local_request_queue()      -> window.__cly.snapshotQueues().rq (wire-mapped)
//
// The RC-sequencing block uses the modern remote-config plugin (auto-fetch gate
// is open by default — the legacy `inst.remote_config = fn` that enabled it) and
// a fakeTransport (the legacy fake_request_handler equivalent): each send is
// captured as { functionName, url, payload }, so the legacy
// req.functionName / req.params.device_id assertions map to sent[].functionName /
// sent[].payload.device_id. `fakeServer.clear()` -> baseline the sent length.
import { createClient, events, users, sessions, remoteConfig } from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper.js");

// ========================================
// Device ID change tests
// These tests are to test the device id change functionality after init
// Four situation this occurs is temp id enabling, disabling, change ID with and without merge
// ========================================

let client;

/**
 *
 * @param {*} offline  - offline mode
 */
function initMain(offline) {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        // Single unified knob: offlineMode enters
        // TEMPORARY-ID mode (device_id = "[CLY]_temp_id") AND suppresses all
        // sends. Replaces the old split offline + temporaryDeviceId pair — the
        // core now derives the temp id from offlineMode directly.
        offlineMode: offline,
        // Parity: legacy folded buffered events into the request queue promptly
        // (per add_event / on each operation boundary), so event1 and event2 land
        // as SEPARATE requests with the device id live at fold time. The modern
        // core batches up to maxEventBatchSize (default 100) and otherwise only
        // folds on the 500 ms heartbeat — too slow for this spec's 100 ms first
        // fetch and it would merge both events into one request. maxEventBatchSize:1
        // folds each track() synchronously, reproducing the legacy request
        // granularity deterministically without changing any test wait.
        maxEventBatchSize: 1,
    }).use(events()).use(users()).use(sessions());
    window.__cly = client;
}

/**
 *
 * @param {String} param - event param for value of key
 * @returns {Object}- event object
 */
function eventObj(param) {
    return {
        key: param,
        segmentation: {
            id: "id"
        }
    };
}

/**
 * This function tests the device id change after init
 * @param {Function} callbackSecond - callback to be called for device ID change
 * @param {Function} callbackInitial - callback to be called after init
 * @param {Boolean} generatedID - if the device ID is generated,
 */
function testDeviceIdInReqs(callbackSecond, callbackInitial, generatedID) {
    callbackSecond = callbackSecond || function() { };
    generatedID = generatedID || "new ID";
    let initialID;

    if (callbackInitial) {
        callbackInitial(); // this is for enabling offline mode
    }

    client.events.track(eventObj("1")); // record an event.

    cy.fetch_local_request_queue().then((eq) => {
        if (callbackInitial) { // testing default config
            cy.log(eq);
            expect(eq.length).to.equal(3); // 3 requests
            initialID = eq[0].device_id; // get the new id from first item in the queue
            expect(initialID.length).to.equal(36); // it should be a valid uuid

            expect(eq[0].device_id).to.not.equal("[CLY]_temp_id"); // it should not be the temp id
            expect(eq[0].device_id).to.equal(initialID);

            expect(eq[1].device_id).to.not.equal("[CLY]_temp_id"); // it should not be the temp id
            expect(eq[1].device_id).to.equal(initialID);

            expect(eq[2].device_id).to.equal("[CLY]_temp_id"); // last recorded has the temp id
        }
        else { // testing offline init
            expect(eq.length).to.equal(1); // only 1 request which is the event we recorded
            expect(eq[0].device_id).to.equal("[CLY]_temp_id"); // and it has the temp id
        }

        // now lets disable temp mode
        callbackSecond(); // and give a new device id or not
        client.events.track(eventObj("2")); // record another event
        client.users.set({ name: "name" }); // record user details
        cy.wait(500); // wait for the request to be sent

        cy.fetch_local_request_queue().then((eq2) => {
            expect(eq2.length).to.equal(callbackInitial ? 5 : 3); // now 3 or 5 requests depending test mode
            if (generatedID && generatedID !== "new ID") { // if we have a generated id, in case disable_offline_mode is called without new id
                generatedID = eq2[0].device_id; // get the new id from any item in the queue
                expect(generatedID).to.not.equal("[CLY]_temp_id"); // it should not be the temp id
                expect(generatedID.length).to.equal(36); // it should be a valid uuid
            }

            // TODO: maybe make this part shorter
            if (callbackInitial) { // testing default config
                expect(eq2[0].device_id).to.equal(initialID);
                expect(eq2[1].device_id).to.equal(initialID);
                expect(eq2[2].device_id).to.equal(generatedID === "new ID" ? generatedID : initialID);
                expect(eq2[3].device_id).to.equal(generatedID === "new ID" ? generatedID : initialID);
                expect(eq2[4].device_id).to.equal(generatedID === "new ID" ? generatedID : initialID);
            }
            else { // testing offline init
                expect(eq2[0].device_id).to.equal(generatedID);
                expect(eq2[1].device_id).to.equal(generatedID);
                expect(eq2[2].device_id).to.equal(generatedID);
            }
        });
    });
}

describe("Device ID change tests ", ()=>{
    // ========================================
    // init time offline mode tests
    // start offline ->
    // record an even ->
    // change id/ disable offline mode ->
    // record another event and user details ->
    // check the device id in the requests
    // ========================================

    it("Check init time temp mode with disable_offline_mode with new ID", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(true); // init in offline mode
            testDeviceIdInReqs(()=>{
                client.disableOfflineMode("new ID");
            });
        });
    });
    it("Check init time temp mode with disable_offline_mode without new ID", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(true); // init in offline mode
            testDeviceIdInReqs(()=>{
                client.disableOfflineMode();
            }, undefined, true);
        });
    });
    it("Check init time temp mode with merge change_id", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(true); // init in offline mode
            testDeviceIdInReqs(()=>{
                client.changeDeviceID("new ID", { merge: true });
            });
        });
    });
    it("Check init time temp mode with non-merge change_id", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(true); // init in offline mode
            testDeviceIdInReqs(()=>{
                client.changeDeviceID("new ID", { merge: false });
            });
        });
    });
    it("Check init time temp mode with set_id", () => {
        hp.haltAndClearStorage(() => {
            initMain(true); // init in offline mode
            testDeviceIdInReqs(() => {
                client.setID("new ID");
            });
        });
    });

    // ========================================
    // default init configuration tests
    // start online ->
    // record an even and user details ->
    // enable offline mode ->
    // record another event ->
    // change id/ disable offline mode ->
    // record another event and user details ->
    // check the device id in the requests
    // ========================================

    it("Check default init with enable_offline_mode then disable_offline_mode with new ID", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(false); // init normally
            testDeviceIdInReqs(()=>{
                client.disableOfflineMode("new ID");
            }, ()=>{
                client.events.track(eventObj("0")); // record an event prior
                client.users.set({ name: "name2" }); // record user details
                cy.wait(1000); // wait for the request to be sent
                client.enableOfflineMode();
            });
        });
    });
    it("Check default init with enable_offline_mode then disable_offline_mode with no ID", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(false); // init normally
            testDeviceIdInReqs(()=>{
                client.disableOfflineMode();
            }, ()=>{
                client.events.track(eventObj("0")); // record an event prior
                client.users.set({ name: "name2" }); // record user details
                cy.wait(1000); // wait for the request to be sent
                client.enableOfflineMode();
            }, true);
        });
    });
    it("Check default init with enable_offline_mode then change_id with merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(false); // init normally
            testDeviceIdInReqs(()=>{
                client.changeDeviceID("new ID", { merge: true });
            }, ()=>{
                client.events.track(eventObj("0")); // record an event prior
                client.users.set({ name: "name2" }); // record user details
                cy.wait(1000); // wait for the request to be sent
                client.enableOfflineMode();
            });
        });
    });
    it("Check default init with enable_offline_mode then change_id with non-merge", ()=>{
        hp.haltAndClearStorage(() => {
            initMain(false); // init normally
            testDeviceIdInReqs(()=>{
                client.changeDeviceID("new ID", { merge: false });
            }, ()=>{
                client.events.track(eventObj("0")); // record an event prior
                client.users.set({ name: "name2" }); // record user details
                cy.wait(1000); // wait for the request to be sent
                client.enableOfflineMode();
            });
        });
    });
});

describe("Set ID change tests ", () => {
    it('set_id should be non merge as there was dev provided id', () => {
        hp.haltAndClearStorage(() => {
            client = createClient({
                appKey: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                testMode: true,
                deviceId: "old ID",
                maxEventBatchSize: 1, // see initMain — fold each event() synchronously for legacy request granularity
            }).use(events()).use(users()).use(sessions());
            window.__cly = client;
            client.events.track(eventObj("1")); // record an event.
            cy.wait(500); // wait for the request to be sent
            cy.fetch_local_request_queue().then((eq) => {
                expect(eq[0].device_id).to.equal("old ID");
                client.setID("new ID");
                client.events.track(eventObj("2")); // record another event
                cy.wait(500); // wait for the request to be sent
                cy.fetch_local_request_queue().then((eq2) => {
                    expect(eq2.length).to.equal(3); // no merge request
                    expect(eq2[0].device_id).to.equal("old ID");
                    expect(eq2[0].events).to.contains('"key\":\"1\"');
                    expect(eq2[1].device_id).to.equal("new ID");
                    expect(eq2[1].begin_session).to.equal(1);
                    expect(eq2[2].device_id).to.equal("new ID");
                    expect(eq2[2].events).to.contains('"key\":\"2\"');
                });
            });
        });
    });
    it('set_id should be merge as there was sdk generated id', () => {
        hp.haltAndClearStorage(() => {
            initMain(false); // init normally
            client.events.track(eventObj("1")); // record an event.
            cy.wait(500); // wait for the request to be sent
            let generatedID;
            cy.fetch_local_request_queue().then((eq) => {
                cy.log(eq);
                generatedID = eq[0].device_id; // get the new id from first item in the queue
                client.setID("new ID");
                client.events.track(eventObj("2")); // record another event
                cy.wait(500); // wait for the request to be sent
                cy.fetch_local_request_queue().then((eq2) => {
                    cy.log(eq2);
                    expect(eq2.length).to.equal(3); // merge request
                    expect(eq2[0].device_id).to.equal(generatedID);
                    expect(eq2[0].events).to.contains('"key\":\"1\"');
                    expect(eq2[1].device_id).to.equal("new ID");
                    expect(eq2[1].old_device_id).to.equal(generatedID);
                    expect(eq2[2].device_id).to.equal("new ID");
                    expect(eq2[2].events).to.contains('"key\":\"2\"');
                });
            });
        });
    });

});

describe("Device ID remote config sequencing", () => {
    it("delays remote config refetch by 1 second after merge device ID changes", () => {
        hp.haltAndClearStorage(() => {
            // Legacy fake_request_handler -> a fakeTransport that captures every
            // send as { functionName, url, payload }. The modern RC auto-fetch
            // gate is OPEN by default (the legacy `inst.remote_config = fn` that
            // turned it on), so no per-instance wiring is needed.
            const transport = fakeTransport({ alwaysOk: true });
            client = createClient({
                appKey: hp.appKey,
                url: "https://test.count.ly",
                deviceId: "old ID",
                useExplicitRcApi: true,
                disableSBSUpdates: true,
                transport,
            }).use(remoteConfig({ useExplicitRcApi: true }));
            window.__cly = client;
            window.__clyTransport = transport;

            let baseIdx = 0;
            cy.wait(hp.sWait).then(() => {
                // fakeServer.clear() equivalent: ignore any init-time RC fetch.
                baseIdx = transport.sent.length;
                client.changeDeviceID("new ID", { merge: true });
            });

            cy.wait(300).then(() => {
                const early = transport.sent.slice(baseIdx).find((req) => req.functionName === "fetch_remote_config_explicit");
                expect(early).to.not.exist;
            });

            cy.wait(1100).then(() => {
                const rc = transport.sent.slice(baseIdx).find((req) => req.functionName === "fetch_remote_config_explicit");
                expect(rc).to.exist;
                expect(rc.payload.device_id).to.equal("new ID");
            });
        });
    });
});
