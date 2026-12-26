/* eslint-disable require-jsdoc */
//
// Regression spec for the browser-entry init-parity fixes:
// The modern browser entry now mirrors the legacy entry's synchronous
// init resolution for the `?cly_device_id=` URL device id and the legacy-web
// `${appKey}/cly_id` key migration (src/entries/browser.js). NOT a legacy port —
// it isolates the two newly-added resolution paths with the simple snapshotQueues
// harness (the full tests/cypress/e2e/device_id_init_scenarios.cy.js port needs the
// fake_request_handler harness; tracked separately).
//
// Uses testMode:true to hold the request queue for inspection and
// maxEventBatchSize:1 so a tracked event folds synchronously, carrying the
// resolved device_id + numeric `t` on the wire.
import { createClient, events, DeviceIdType, migrateLegacyData } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const appKey = "TEST_APP_KEY";
// Numeric `t` wire values (core DEVICE_ID_TYPE_TO_NUMERIC), keyed off the public
// DeviceIdType enum so we don't hardcode the strings.
const T = {
    [DeviceIdType.DEVELOPER_SUPPLIED]: 0,
    [DeviceIdType.SDK_GENERATED]: 1,
    [DeviceIdType.TEMPORARY_ID]: 2,
    [DeviceIdType.URL_PROVIDED]: 3,
};

let client;
function initMain(opts) {
    client = createClient(Object.assign({
        appKey,
        url: "https://your.domain.count.ly",
        testMode: true,
        maxEventBatchSize: 1,
    }, opts)).use(events());
    window.__cly = client;
}

// Seed the MODERN persisted identity (countly:<appKey>:deviceId).
function seedModern(id, type) {
    window.localStorage.setItem(`countly:${appKey}:deviceId`, JSON.stringify({ id, type }));
}
// Seed a LEGACY-web identity (${appKey}/cly_id + cly_id_type) to exercise migration.
function seedLegacy(id, numericType) {
    window.localStorage.setItem(`${appKey}/cly_id`, id);
    if (numericType !== undefined) window.localStorage.setItem(`${appKey}/cly_id_type`, String(numericType));
}

describe("Device ID URL + legacy-migration init parity", () => {
    it("resolves a ?cly_device_id= URL id synchronously (type url-provided, t=3 on wire)", () => {
        hp.haltAndClearStorage(() => {
            initMain({ getSearchQuery: () => "?cly_device_id=someID" });
            expect(client.deviceId).to.equal("someID");
            expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
            client.events.track({ key: "e", segmentation: { a: 1 } });
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq[0].device_id).to.equal("someID");
                expect(rq[0].t).to.equal(T[DeviceIdType.URL_PROVIDED]);
            });
        });
    });

    it("URL id LOSES to a stored real identity (stored-wins)", () => {
        hp.haltAndClearStorage(() => {
            seedModern("realStored", DeviceIdType.DEVELOPER_SUPPLIED);
            initMain({ getSearchQuery: () => "?cly_device_id=urlID" });
            expect(client.deviceId).to.equal("realStored");
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
        });
    });

    it("URL id BEATS a stored temp placeholder", () => {
        hp.haltAndClearStorage(() => {
            seedModern("[CLY]_temp_id", DeviceIdType.TEMPORARY_ID);
            initMain({ getSearchQuery: () => "?cly_device_id=urlID" });
            expect(client.deviceId).to.equal("urlID");
            expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
        });
    });

    it("clearStoredID + URL id → URL id wins via the fresh acquisition channel", () => {
        hp.haltAndClearStorage(() => {
            seedModern("realStored", DeviceIdType.DEVELOPER_SUPPLIED);
            initMain({ clearStoredID: true, getSearchQuery: () => "?cly_device_id=urlID" });
            expect(client.deviceId).to.equal("urlID");
            expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
        });
    });

    it("takes over a legacy-web ${appKey}/cly_id also without migrateLegacyData, and leaves it in place", () => {
        hp.haltAndClearStorage(() => {
            seedLegacy("legacyID", 0);
            initMain({});
            expect(client.deviceId).to.equal("legacyID");
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            expect(window.localStorage.getItem(`${appKey}/cly_id`)).to.equal("legacyID");
        });
    });

    it("migrates a legacy-web ${appKey}/cly_id (developer-supplied) into the modern id", () => {
        hp.haltAndClearStorage(() => {
            seedLegacy("legacyID", 0); // 0 = DEVELOPER_SUPPLIED (legacy numeric)
            initMain({ migrateLegacyData });
            expect(client.deviceId).to.equal("legacyID");
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            client.events.track({ key: "e", segmentation: { a: 1 } });
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq[0].device_id).to.equal("legacyID");
                expect(rq[0].t).to.equal(T[DeviceIdType.DEVELOPER_SUPPLIED]);
            });
        });
    });

    it("does not take over a legacy-web stored TEMP placeholder", () => {
        hp.haltAndClearStorage(() => {
            seedLegacy("[CLY]_temp_id", 2); // 2 = TEMPORARY_ID (legacy numeric)
            initMain({ migrateLegacyData });
            expect(client.deviceId).not.to.equal("[CLY]_temp_id");
            expect(client.deviceIdType).to.equal(DeviceIdType.SDK_GENERATED);
        });
    });

    it("a custom deviceId overrides a stored TEMP placeholder", () => {
        hp.haltAndClearStorage(() => {
            seedModern("[CLY]_temp_id", DeviceIdType.TEMPORARY_ID);
            initMain({ deviceId: "customID" });
            expect(client.deviceId).to.equal("customID");
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
        });
    });
});
