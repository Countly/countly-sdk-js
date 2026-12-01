/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/storage_change.cy.js. The behavior under
// test is the RAM-only cross-tab device-id override: client._overrideDeviceId(raw)
// (src/core/client.js) -> deviceIdMgr.overrideId (device-id.js) sets the id
// verbatim (coerced numbers/''/null) with NO session restart / consent reset.
//
// The modern core intentionally installs NO window 'storage' listener — that
// host-adapter wiring lives only in the legacy shim (shim.js:101-110). So the
// harness plays the shim's host-adapter role: ONE window 'storage' listener that
// routes a `${appKey}/cly_id` change to the matching instance's _overrideDeviceId.
// The SDK method does the real work; the listener is just the trigger, exactly as
// the shim provided it. triggerStorageChange (integration_helper.js) dispatches
// the StorageEvent (newValue coerces number->string, null->null), same as legacy.
import { createClient, events, users } from 'countly-sdk-javascript/browser';
import { triggerStorageChange } from "../support/integration_helper";
var hp = require("../support/helper");

const userDetailObj = hp.userDetailObj;
const longId = "12345678901234567890123456789012345678901234567890123456789012345678901234567890";

// Host-adapter listener (mirror shim.js:101-110): route `${appKey}/cly_id` -> instance._overrideDeviceId.
function installStorageListener() {
    window.addEventListener("storage", (e) => {
        if (!e.key) return;
        const idx = e.key.lastIndexOf("/");
        if (idx === -1) return;
        const appKey = e.key.slice(0, idx);
        if (e.key.slice(idx + 1) !== "cly_id") return;
        const inst = window["__cly_" + appKey];
        if (inst && typeof inst._overrideDeviceId === "function") inst._overrideDeviceId(e.newValue);
    });
}

function initMain(appKey, deviceId) {
    const client = createClient({
        appKey,
        url: "https://your.domain.count.ly",
        deviceId,
        testModeEq: true,
        testMode: true,
    }).use(events()).use(users({ batch: true }));
    window["__cly_" + appKey] = client;
    window.__cly = client; // for haltAndClearStorage
    return client;
}

let listenerInstalled = false;

describe("Multi tab storage change test", () => {
    before(() => {
        if (!listenerInstalled) { installStorageListener(); listenerInstalled = true; }
    });

    // onStorageChange is a ram only operation
    it("Check device ID changes at a different tab are reflected correctly", () => {
        hp.haltAndClearStorage(() => {
            const client = initMain("TEST_APP_KEY", 0);

            // numerical device ID provided at init is converted to string
            expect(client.deviceId).to.equal("0");

            // Check short string id is set correctly
            triggerStorageChange("TEST_APP_KEY/cly_id", "123");
            expect(client.deviceId).to.equal("123");

            // Check empty string id is set correctly
            triggerStorageChange("TEST_APP_KEY/cly_id", "");
            expect(client.deviceId).to.equal("");

            // Check null id is set correctly
            triggerStorageChange("TEST_APP_KEY/cly_id", null);
            expect(client.deviceId).to.equal(null);

            // Check long string numerical id is set correctly
            triggerStorageChange("TEST_APP_KEY/cly_id", longId);
            expect(client.deviceId).to.equal(longId);
            client.users.set(userDetailObj);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetailObj);
                expect(rq[0].device_id).to.equal(longId);
            });

            // Check numerical conversion to string (positive)
            triggerStorageChange("TEST_APP_KEY/cly_id", 123);
            expect(client.deviceId).to.equal("123");

            // Check numerical conversion to string (negative)
            triggerStorageChange("TEST_APP_KEY/cly_id", -123);
            expect(client.deviceId).to.equal("-123");

            // Check numerical conversion to string (0)
            triggerStorageChange("TEST_APP_KEY/cly_id", 0);
            expect(client.deviceId).to.equal("0");

            // Check object-ish string is set verbatim
            triggerStorageChange("TEST_APP_KEY/cly_id", "{}");
            expect(client.deviceId).to.equal("{}");
        });
    });

    it("Check in multi instance scenarions device ID assigned correctly", () => {
        hp.haltAndClearStorage(() => {
            const firstIns = initMain("TEST_APP_KEY1", 0);
            const secondIns = initMain("TEST_APP_KEY2", -1);
            window.__cly = firstIns;

            // numerical device ID provided at init is converted to string
            expect(firstIns.deviceId).to.equal("0");
            expect(secondIns.deviceId).to.equal("-1");

            // Check long string numerical id is set correctly for ONLY the routed instance
            triggerStorageChange("TEST_APP_KEY1/cly_id", longId);
            expect(firstIns.deviceId).to.equal(longId);
            expect(secondIns.deviceId).to.equal("-1");

            // Check ID in request queue is set correctly for the correct instance
            firstIns.users.set(userDetailObj);
            cy.fetch_local_request_queue("TEST_APP_KEY1").then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetailObj, undefined, "TEST_APP_KEY1");
                expect(rq[0].device_id).to.equal(longId);
            });
            secondIns.users.set(userDetailObj);
            cy.fetch_local_request_queue("TEST_APP_KEY2").then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetailObj, undefined, "TEST_APP_KEY2");
                expect(rq[0].device_id).to.equal("-1");
            });
        });
    });
});
