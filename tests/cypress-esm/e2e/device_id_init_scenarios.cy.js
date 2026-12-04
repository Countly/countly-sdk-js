/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/device_id_init_scenarios.cy.js (the 80-case
// device-id resolution + change_id/offline matrix). STRICT-CADENCE port: the modern
// send cadence was empirically verified to MATCH the legacy counts (init: 3 direct /
// 2 queued; offline-init: 0 direct), so the legacy count assertions are kept.
//
//   legacy (shim / global)                         modern (createClient + plugins)
//   --------------------------------------------   --------------------------------------------
//   Countly.init({device_id, offline_mode,         createClient({deviceId, offlineMode, clearStoredID,
//     clear_stored_id, getSearchQuery})              getSearchQuery, transport}).use(metrics/events/sessions/views)
//   Countly.get_device_id()                        client.deviceId
//   Countly.get_device_id_type()                   client.deviceIdType (STRING enum; NOT collapsed —
//                                                    returns 'url-provided' where legacy public collapsed to developer)
//   Countly._internals.getInternalDeviceIdType()   NUM[client.deviceIdType] (numeric 0..3)
//   Countly.change_id(id)                          client.changeDeviceID(id, {merge:false})
//   Countly.enable_offline_mode()                  client.enableOfflineMode()
//   begin_session/track_pageview/add_event         client.sessions.begin()/views.track()/events.track()
//   Countly._internals.testingGetRequests()        window.__clyTransport.sent  (read SYNC so sync change_id
//                                                    calls interleave in legacy order; entries {payload,functionName})
//   Countly._internals.getLocalQueues()            window.__cly.snapshotQueues() ({rq,eq} raw envelopes)
//
// Failing transport (alwaysOk:false) + NO testMode mirrors the legacy unreachable
// host: every send is attempted (captured in .sent) but fails, so requests stay
// queued (same retention the count assertions rely on; same pattern as sdk_behavior.cy.js).
import { createClient, metrics, events, sessions, views, DeviceIdType } from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

// Internal numeric device-id types (legacy DeviceIdTypeInternalEnums): the
// request `t` stamp + getInternalDeviceIdType. url-provided stays distinct (3).
const NUM = { 'developer-supplied': 0, 'sdk-generated': 1, 'temporary-id': 2, 'url-provided': 3 };
const DID = { DEVELOPER_SUPPLIED: 0, SDK_GENERATED: 1, TEMPORARY_ID: 2, URL_PROVIDED: 3 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sWait2 = 600;

let client, transport;
function initMain(deviceId, offline, searchQuery, clear) {
    transport = fakeTransport({ alwaysOk: false });
    client = createClient({
        appKey: hp.appKey,
        url: "https://d.count.ly",
        deviceId: deviceId,
        transport: transport,
        clearStoredID: clear,
        getSearchQuery: function() { return searchQuery; },
        offlineMode: offline,
    }).use(metrics()).use(events()).use(sessions({ sessionCookie: true })).use(views({ sessionCookie: true }));
    window.__cly = client;
    window.__clyTransport = transport;
}

// ---- SYNC inspection (read live state so sync change_id calls keep legacy order) ----
function sentReqs() { return window.__clyTransport.sent; }
function storedRq() { return hp.waitingRequests(); }
function storedEq() { return window.__cly.snapshotQueues().eq; }

function validateSdkGeneratedId(id) {
    expect(id).to.exist;
    expect(id.length).to.eq(36);
    expect(UUID_RE.test(id)).to.be.ok;
}
function validateInternalDeviceIdType(expectedNum) {
    expect(NUM[client.deviceIdType]).to.eq(expectedNum);
}
function checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, temp, afterOffline) {
    const directReqs = sentReqs();
    cy.log("Direct reqs: " + JSON.stringify(directReqs.map(r => r.functionName)));
    expect(directReqs.length).to.eq(temp ? 0 : afterOffline ? 4 : 3);
    for (let i = 0; i < directReqs.length; i++) {
        if (afterOffline && directReqs[i].functionName === "server_config" && i === directReqs.length - 1) {
            expect(directReqs[i].payload.device_id).to.be.oneOf(["id_2", "storedID", "newID"]);
            expect(directReqs[i].payload.t).to.eq(DID.DEVELOPER_SUPPLIED);
        } else {
            expect(directReqs[i].payload.device_id).to.eq(afterInitDeviceId);
            expect(directReqs[i].payload.t).to.eq(afterInitDeviceIdType);
        }
    }
}
function checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType) {
    const rq = storedRq();
    expect(storedEq().length).to.eq(0);
    expect(rq.length).to.eq(2);
    for (let i = 0; i < rq.length; i++) {
        expect(rq[i].payload.device_id).to.eq(afterInitDeviceId);
        expect(rq[i].payload.t).to.eq(afterInitDeviceIdType);
    }
}
function checkStoredReqQueueAfterIDChange(changedID, changedIDType, afterOffline) {
    const rq = storedRq();
    expect(storedEq().length).to.eq(0);
    let expectedL = 5;
    if (afterOffline === true) expectedL = 3;   // offline enter/exit: no session end/begin
    if (afterOffline === 2) expectedL = 6;       // offline mode with change id
    if (afterOffline === 3) expectedL = 4;
    expect(rq.length).to.eq(expectedL);
    const lastInd = rq.length - 1;
    expect(rq[lastInd].payload.device_id).to.eq(changedID);
    expect(rq[lastInd].payload.t).to.eq(changedIDType);
}
function generateSomeEvents() {
    client.sessions.begin();
    client.views.track("/");
    client.events.track({ key: "test", segmentation: { segment: "segment" } });
}
function setURLCheck(deviceID) {
    const afterInitDeviceId = client.deviceId;
    // legacy public get_device_id_type COLLAPSED url->developer; modern deviceIdType
    // exposes the raw 'url-provided' — so we assert URL_PROVIDED directly.
    expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
    expect(afterInitDeviceId).to.eq(deviceID);
    validateInternalDeviceIdType(DID.URL_PROVIDED);
    generateSomeEvents();
    cy.wait(sWait2).then(() => {
        checkEachDirectReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
        checkEachStoredReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
        changeIDTests(afterInitDeviceId, DID.URL_PROVIDED);
    });
}
function changeIDTests(afterInitDeviceId, afterInitDeviceIdType, afterOffline) {
    client.changeDeviceID("id_1", { merge: false });
    const changedID = client.deviceId;
    const changedIDType = NUM[client.deviceIdType];
    if (afterOffline) {
        afterInitDeviceId = changedID;
        afterInitDeviceIdType = changedIDType;
    }
    expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
    expect(changedID).to.eq("id_1");
    validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
    generateSomeEvents();
    cy.wait(1200).then(() => {
        checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
        checkStoredReqQueueAfterIDChange(changedID, changedIDType, afterOffline);
        client.enableOfflineMode();
        client.changeDeviceID("id_2", { merge: false });
        const changedID2 = client.deviceId;
        const changedIDType2 = NUM[client.deviceIdType];
        expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
        expect(changedID2).to.eq("id_2");
        validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
        generateSomeEvents();
        cy.wait(1200).then(() => {
            checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, false, true);
            checkStoredReqQueueAfterIDChange(changedID2, changedIDType2, afterOffline ? 3 : 2);
        });
    });
}

// Stored real device-id wins over config deviceId / url / offline (legacy seeded
// the legacy `${appKey}/cly_id` keys; the modern equivalent of "a prior session
// persisted an id" is the modern `countly:${appKey}:deviceId` {id,type} state —
// the legacy-key migration path is covered separately by device_id_url_migration).
function storedIDUsingTests(customID, offline, utm) {
    hp.haltAndClearStorage(() => {
        window.localStorage.setItem(`countly:${hp.appKey}:deviceId`, JSON.stringify({ id: "storedID", type: DeviceIdType.DEVELOPER_SUPPLIED }));
        initMain(customID, offline, utm);
        const afterInitDeviceId = client.deviceId;
        const afterInitDeviceIdType = NUM[client.deviceIdType];
        expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
        expect(afterInitDeviceId).to.eq("storedID");
        validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
        generateSomeEvents();
        cy.wait(sWait2).then(() => {
            checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
            checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
            changeIDTests(afterInitDeviceId, afterInitDeviceIdType);
        });
    });
}

// Parametrized scenario (tests 25-48): optionally seed a prior-session identity,
// init with deviceId/offline/utm/clear, assert the resolved id+type, then run the
// shared direct/stored/change battery. `type` is the expected internal numeric type
// (0 dev / 1 sdk / 2 temp / 3 url). Temp => 0 direct reqs + the offline change cadence.
const TYPE_STR = ['developer-supplied', 'sdk-generated', 'temporary-id', 'url-provided'];
function scenario(opts) {
    hp.haltAndClearStorage(() => {
        if (opts.seed) window.localStorage.setItem(`countly:${hp.appKey}:deviceId`, JSON.stringify(opts.seed));
        initMain(opts.deviceId, opts.offline, opts.utm, opts.clear);
        const id = client.deviceId;
        expect(client.deviceIdType).to.equal(TYPE_STR[opts.type]);
        if (opts.type === 1) validateSdkGeneratedId(id);
        if (opts.expectId !== undefined) expect(id).to.eq(opts.expectId);
        if (opts.notEq !== undefined) expect(id).to.not.eq(opts.notEq);
        validateInternalDeviceIdType(opts.type);
        generateSomeEvents();
        cy.wait(sWait2).then(() => {
            checkEachDirectReqForIDandT(id, opts.type, opts.type === 2);
            checkEachStoredReqForIDandT(id, opts.type);
            if (!opts.noChange) changeIDTests(id, opts.type, opts.type === 2 ? true : undefined);
        });
    });
}
const STORED_TEMP = { id: '[CLY]_temp_id', type: DeviceIdType.TEMPORARY_ID };
const STORED_REAL = { id: 'storedID', type: DeviceIdType.DEVELOPER_SUPPLIED };

// Asserts every request in `queue` carries the expected numeric `t` (device-id type).
function checkRequestsForT(queue, expectedType) {
    for (let i = 0; i < queue.length; i++) {
        expect(queue[i].t).to.exist;
        expect(queue[i].t).to.eq(expectedType);
    }
}

// Stored-UUID precedence (tests 49-64): first init generates+persists a UUID, halt,
// then re-init with new config. Without clear, the stored UUID WINS over config/url/
// offline (stored-real-wins). With clear, the UUID is wiped → first-init resolution.
function storedUUIDTest(opts) {
    hp.haltAndClearStorage(() => {
        initMain(undefined, false, undefined);
        // The modern device-id persist is ASYNC (storage.set). Wait for the
        // generated UUID to land in localStorage before halt+re-init, so the
        // re-init's sync pre-resolution actually finds the stored identity
        // (otherwise config/url/offline leak through — legacy persisted sync).
        const oldUUID = client.deviceId;
        cy.wait(400).then(() => {
            // halt() deletes the stored data and a page reload keeps it, so the stored device ID is put back
            const storedId = window.localStorage.getItem(`countly:${hp.appKey}:deviceId`);
            client.halt();
            if (storedId !== null) window.localStorage.setItem(`countly:${hp.appKey}:deviceId`, storedId);
            initMain(opts.deviceId, opts.offline, opts.utm, opts.clear);
            expect(client.deviceIdType).to.equal(TYPE_STR[opts.type]);
            if (opts.type === 1) validateSdkGeneratedId(client.deviceId);
            if (opts.eqOld) expect(client.deviceId).to.eq(oldUUID);
            else expect(client.deviceId).to.not.eq(oldUUID);
            validateInternalDeviceIdType(opts.type);
            client.sessions.begin();
            cy.fetch_local_request_queue().then((rq) => {
                checkRequestsForT(rq, opts.type);
            });
        });
    });
}

// change_id / offline flow (tests 73-80, == 9-16 with clear flag; clear is a no-op
// when no id is stored). initType is the post-init internal type; postDirect selects
// whether the post-change direct reqs carry the init id or the changed id.
function changeFlowTest(o) {
    hp.haltAndClearStorage(() => {
        initMain(o.deviceId, o.offline, o.utm, true);
        const initId = client.deviceId;
        expect(client.deviceIdType).to.equal(TYPE_STR[o.initType]);
        if (o.initType === 1) validateSdkGeneratedId(initId);
        if (o.initId) expect(initId).to.eq(o.initId);
        validateInternalDeviceIdType(o.initType);
        generateSomeEvents();
        cy.wait(sWait2).then(() => {
            checkEachDirectReqForIDandT(initId, o.initType, o.initType === 2);
            checkEachStoredReqForIDandT(initId, o.initType);
            if (o.offlineBefore) client.enableOfflineMode();
            client.changeDeviceID(o.changeTo, { merge: false });
            const changedID = client.deviceId;
            const changedType = NUM[client.deviceIdType];
            expect(changedID).to.eq(o.changeTo);
            validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
            generateSomeEvents();
            cy.wait(1200).then(() => {
                const dId = o.postDirect === 'changed' ? changedID : initId;
                const dType = o.postDirect === 'changed' ? changedType : o.initType;
                checkEachDirectReqForIDandT(dId, dType, false, o.postAfterOffline);
                checkStoredReqQueueAfterIDChange(changedID, changedType, o.queueAfter);
            });
        });
    });
}

describe("Device Id tests during first init", () => {
    it("1-SDK is initialized without custom device id, without offline mode, without utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.eq(DeviceIdType.SDK_GENERATED);
            validateSdkGeneratedId(afterInitDeviceId);
            validateInternalDeviceIdType(DID.SDK_GENERATED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                changeIDTests(afterInitDeviceId, afterInitDeviceIdType);
            });
        });
    });
    it("2-SDK is initialized with custom device id, without offline mode, without utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID", false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            expect(afterInitDeviceId).to.eq("customID");
            validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                changeIDTests(afterInitDeviceId, afterInitDeviceIdType);
            });
        });
    });
    it("3-SDK is initialized without custom device id, with offline mode, without utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.TEMPORARY_ID);
            expect(afterInitDeviceId).to.eq("[CLY]_temp_id");
            validateInternalDeviceIdType(DID.TEMPORARY_ID);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, true);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                changeIDTests(afterInitDeviceId, afterInitDeviceIdType, true);
            });
        });
    });
    it("4-SDK is initialized without custom device id, without offline mode, with utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, "?cly_device_id=someID");
            setURLCheck("someID");
        });
    });
    it("5-SDK is initialized with custom device id, with offline mode, without utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID", true, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            expect(afterInitDeviceId).to.eq("customID");
            validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                changeIDTests(afterInitDeviceId, afterInitDeviceIdType);
            });
        });
    });
    it("6-SDK is initialized with custom device id, without offline mode, with utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID2", false, "?cly_device_id=someID1");
            setURLCheck("someID1");
        });
    });
    it("7-SDK is initialized without custom device id, with offline mode, with utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true, "?cly_device_id=someID2");
            setURLCheck("someID2");
        });
    });
    it("8-SDK is initialized with custom device id, with offline mode, with utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID3", true, "?cly_device_id=someID3");
            setURLCheck("someID3");
        });
    });

    // ---- change_id / offline pairs (tests 9-16) ----
    it("9-SDK is initialized with no device id, not offline mode, not utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.SDK_GENERATED);
            validateInternalDeviceIdType(DID.SDK_GENERATED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
                expect(changedID).to.eq("storedID");
                validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType);
                });
            });
        });
    });
    it("10-SDK is initialized with no device id, not offline mode, not utm device id, but then offline", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.SDK_GENERATED);
            validateInternalDeviceIdType(DID.SDK_GENERATED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.enableOfflineMode();
                client.changeDeviceID("newID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
                expect(changedID).to.eq("newID");
                validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, false, true);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType, true);
                });
            });
        });
    });
    it("11-SDK is initialized with user defined device id, not offline mode, not utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain("initID", false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            expect(afterInitDeviceId).to.eq("initID");
            validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
                expect(changedID).to.eq("storedID");
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType);
                });
            });
        });
    });
    it("12-SDK is initialized with user defined device id, not offline mode, not utm device id, but then offline", () => {
        hp.haltAndClearStorage(() => {
            initMain("initID", false, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.DEVELOPER_SUPPLIED);
            expect(afterInitDeviceId).to.eq("initID");
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.enableOfflineMode();
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(changedID).to.eq("storedID");
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, false, true);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType, true);
                });
            });
        });
    });
    it("13-SDK is initialized with no device id, offline mode, no utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.TEMPORARY_ID);
            expect(afterInitDeviceId).to.eq("[CLY]_temp_id");
            validateInternalDeviceIdType(DID.TEMPORARY_ID);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, true);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(changedID).to.eq("storedID");
                validateInternalDeviceIdType(DID.DEVELOPER_SUPPLIED);
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(changedID, changedIDType);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType, true);
                });
            });
        });
    });
    it("14-SDK is initialized with no device id, offline mode, no utm device id, but then offline", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true, undefined);
            const afterInitDeviceId = client.deviceId;
            const afterInitDeviceIdType = NUM[client.deviceIdType];
            expect(client.deviceIdType).to.equal(DeviceIdType.TEMPORARY_ID);
            expect(afterInitDeviceId).to.eq("[CLY]_temp_id");
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, afterInitDeviceIdType, true);
                checkEachStoredReqForIDandT(afterInitDeviceId, afterInitDeviceIdType);
                client.enableOfflineMode();
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(changedID).to.eq("storedID");
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(changedID, changedIDType);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType, true);
                });
            });
        });
    });
    it("15-SDK is initialized with no device id, no offline mode, utm device id", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, "?cly_device_id=someID");
            const afterInitDeviceId = client.deviceId;
            expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
            expect(afterInitDeviceId).to.eq("someID");
            validateInternalDeviceIdType(DID.URL_PROVIDED);
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
                checkEachStoredReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(changedID).to.eq("storedID");
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType);
                });
            });
        });
    });
    it("16-SDK is initialized with no device id, no offline mode, utm device id, but then offline", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, "?cly_device_id=someID");
            const afterInitDeviceId = client.deviceId;
            expect(client.deviceIdType).to.equal(DeviceIdType.URL_PROVIDED);
            expect(afterInitDeviceId).to.eq("someID");
            generateSomeEvents();
            cy.wait(sWait2).then(() => {
                checkEachDirectReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
                checkEachStoredReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED);
                client.enableOfflineMode();
                client.changeDeviceID("storedID", { merge: false });
                const changedID = client.deviceId;
                const changedIDType = NUM[client.deviceIdType];
                expect(changedID).to.eq("storedID");
                generateSomeEvents();
                cy.wait(1200).then(() => {
                    checkEachDirectReqForIDandT(afterInitDeviceId, DID.URL_PROVIDED, false, true);
                    checkStoredReqQueueAfterIDChange(changedID, changedIDType, true);
                });
            });
        });
    });

    // ---- stored real-ID precedence (tests 17-24): stored id wins over config/url/offline ----
    it("17-Stored ID precedence, SDK is initialized with no device id, not offline mode, no utm device id", () => {
        storedIDUsingTests(undefined, undefined, undefined);
    });
    it("18-Stored ID precedence, SDK is initialized with device id, not offline mode, no utm device id", () => {
        storedIDUsingTests("counterID", undefined, undefined);
    });
    it("19-Stored ID precedence, SDK is initialized with no device id, offline mode, no utm device id", () => {
        storedIDUsingTests(undefined, true, undefined);
    });
    it("20-Stored ID precedence, SDK is initialized with no device id, no offline mode, utm device id", () => {
        storedIDUsingTests(undefined, undefined, "?cly_device_id=abab");
    });
    it("21-Stored ID precedence, SDK is initialized with device id, offline mode, no utm device id", () => {
        storedIDUsingTests("counterID", true, undefined);
    });
    it("22-Stored ID precedence, SDK is initialized with device id, no offline mode, utm device id", () => {
        storedIDUsingTests("counterID", undefined, "?cly_device_id=abab");
    });
    it("23-Stored ID precedence, SDK is initialized no device id, offline mode, utm device id", () => {
        storedIDUsingTests(undefined, true, "?cly_device_id=abab");
    });
    it("24-Stored ID precedence, SDK is initialized with device id, offline mode, utm device id", () => {
        storedIDUsingTests("counterID", true, "?cly_device_id=abab");
    });

    // ---- stored TEMP id precedence (tests 25-32): config/url win over a stored temp; else stays temp ----
    it("25-Stored temp ID, no device id, not offline, no utm", () => {
        scenario({ seed: STORED_TEMP, type: 2, expectId: "[CLY]_temp_id" });
    });
    it("26-Stored temp ID, with device id, not offline, no utm", () => {
        scenario({ seed: STORED_TEMP, deviceId: "initID", type: 0, expectId: "initID" });
    });
    it("27-Stored temp ID, no device id, offline, no utm", () => {
        scenario({ seed: STORED_TEMP, offline: true, type: 2, expectId: "[CLY]_temp_id" });
    });
    it("28-Stored temp ID, no device id, no offline, utm", () => {
        scenario({ seed: STORED_TEMP, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("29-Stored temp ID, with device id, offline, no utm", () => {
        scenario({ seed: STORED_TEMP, deviceId: "randomID", offline: true, type: 0, expectId: "randomID" });
    });
    it("30-Stored temp ID, with device id, no offline, utm", () => {
        scenario({ seed: STORED_TEMP, deviceId: "randomID", utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("31-Stored temp ID, no device id, offline, utm", () => {
        scenario({ seed: STORED_TEMP, offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("32-Stored temp ID, with device id, offline, utm", () => {
        scenario({ seed: STORED_TEMP, deviceId: "randomID", offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });

    // ---- cleared real-ID precedence (tests 33-40): clear wipes the stored id → first-init resolution ----
    it("33-Cleared ID, no device id, not offline, no utm", () => {
        scenario({ seed: STORED_REAL, clear: true, type: 1, notEq: "storedID" });
    });
    it("34-Cleared ID, with device id, not offline, no utm", () => {
        scenario({ seed: STORED_REAL, clear: true, deviceId: "randomID", type: 0, expectId: "randomID" });
    });
    it("35-Cleared ID, no device id, offline, no utm", () => {
        scenario({ seed: STORED_REAL, clear: true, offline: true, type: 2, expectId: "[CLY]_temp_id" });
    });
    it("36-Cleared ID, no device id, no offline, utm", () => {
        scenario({ seed: STORED_REAL, clear: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("37-Cleared ID, with device id, offline, no utm", () => {
        scenario({ seed: STORED_REAL, clear: true, deviceId: "randomID", offline: true, type: 0, expectId: "randomID" });
    });
    it("38-Cleared ID, with device id, no offline, utm", () => {
        scenario({ seed: STORED_REAL, clear: true, deviceId: "randomID", utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("39-Cleared ID, no device id, offline, utm", () => {
        scenario({ seed: STORED_REAL, clear: true, offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("40-Cleared ID, with device id, offline, utm", () => {
        scenario({ seed: STORED_REAL, clear: true, deviceId: "randomID", offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });

    // ---- cleared TEMP id precedence (tests 41-48): clear wipes the stored temp → first-init resolution ----
    it("41-Cleared temp ID, no device id, not offline, no utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, type: 1 });
    });
    it("42-Cleared temp ID, with device id, not offline, no utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, deviceId: "randomID", type: 0, expectId: "randomID" });
    });
    it("43-Cleared temp ID, no device id, offline, no utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, offline: true, type: 2, expectId: "[CLY]_temp_id" });
    });
    it("44-Cleared temp ID, no device id, no offline, utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("45-Cleared temp ID, with device id, offline, no utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, deviceId: "randomID", offline: true, type: 0, expectId: "randomID" });
    });
    it("46-Cleared temp ID, with device id, no offline, utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, deviceId: "randomID", utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("47-Cleared temp ID, no device id, offline, utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });
    it("48-Cleared temp ID, with device id, offline, utm", () => {
        scenario({ seed: STORED_TEMP, clear: true, deviceId: "randomID", offline: true, utm: "?cly_device_id=abab", type: 3, expectId: "abab" });
    });

    // ---- stored UUID precedence (tests 49-56): a stored sdk-generated UUID wins over config/url/offline ----
    it("49-Stored UUID, no device id, not offline, no utm", () => {
        storedUUIDTest({ type: 1, eqOld: true });
    });
    it("50-Stored UUID, with device id, not offline, no utm", () => {
        storedUUIDTest({ deviceId: "counterID", type: 1, eqOld: true });
    });
    it("51-Stored UUID, no device id, offline, no utm", () => {
        storedUUIDTest({ offline: true, type: 1, eqOld: true });
    });
    it("52-Stored UUID, no device id, no offline, utm", () => {
        storedUUIDTest({ utm: "?cly_device_id=abab", type: 1, eqOld: true });
    });
    it("53-Stored UUID, with device id, offline, no utm", () => {
        storedUUIDTest({ deviceId: "counterID", offline: true, type: 1, eqOld: true });
    });
    it("54-Stored UUID, with device id, no offline, utm", () => {
        storedUUIDTest({ deviceId: "counterID", utm: "?cly_device_id=abab", type: 1, eqOld: true });
    });
    it("55-Stored UUID, no device id, offline, utm", () => {
        storedUUIDTest({ offline: true, utm: "?cly_device_id=abab", type: 1, eqOld: true });
    });
    it("56-Stored UUID, with device id, offline, utm", () => {
        storedUUIDTest({ deviceId: "counterID", offline: true, utm: "?cly_device_id=abab", type: 1, eqOld: true });
    });

    // ---- stored UUID + clear flag (tests 57-64): UUID wiped → first-init resolution ----
    it("57-Stored UUID cleared, no device id, not offline, no utm", () => {
        storedUUIDTest({ clear: true, type: 1, eqOld: false });
    });
    it("58-Stored UUID cleared, with device id, not offline, no utm", () => {
        storedUUIDTest({ clear: true, deviceId: "counterID", type: 0, eqOld: false });
    });
    it("59-Stored UUID cleared, no device id, offline, no utm", () => {
        storedUUIDTest({ clear: true, offline: true, type: 2, eqOld: false });
    });
    it("60-Stored UUID cleared, no device id, no offline, utm", () => {
        storedUUIDTest({ clear: true, utm: "?cly_device_id=abab", type: 3, eqOld: false });
    });
    it("61-Stored UUID cleared, with device id, offline, no utm", () => {
        storedUUIDTest({ clear: true, deviceId: "counterID", offline: true, type: 0, eqOld: false });
    });
    it("62-Stored UUID cleared, with device id, no offline, utm", () => {
        storedUUIDTest({ clear: true, deviceId: "counterID", utm: "?cly_device_id=abab", type: 3, eqOld: false });
    });
    it("63-Stored UUID cleared, no device id, offline, utm", () => {
        storedUUIDTest({ clear: true, offline: true, utm: "?cly_device_id=abab", type: 3, eqOld: false });
    });
    it("64-Stored UUID cleared, with device id, offline, utm", () => {
        storedUUIDTest({ clear: true, deviceId: "counterID", offline: true, utm: "?cly_device_id=abab", type: 3, eqOld: false });
    });

    // ---- first 8 tests with clear flag set (tests 65-72): clear is a no-op with no stored id ----
    it("65-clear flag, no device id, no offline, no utm", () => {
        scenario({ clear: true, type: 1, noChange: true });
    });
    it("66-clear flag, with device id, no offline, no utm", () => {
        scenario({ clear: true, deviceId: "customID", type: 0, expectId: "customID", noChange: true });
    });
    it("67-clear flag, no device id, offline, no utm", () => {
        scenario({ clear: true, offline: true, type: 2, expectId: "[CLY]_temp_id", noChange: true });
    });
    it("68-clear flag, no device id, no offline, utm", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false, "?cly_device_id=someID", true);
            setURLCheck("someID");
        });
    });
    it("69-clear flag, with device id, offline, no utm", () => {
        scenario({ clear: true, deviceId: "customID", offline: true, type: 0, expectId: "customID", noChange: true });
    });
    it("70-clear flag, with device id, no offline, utm", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID2", false, "?cly_device_id=someID1", true);
            setURLCheck("someID1");
        });
    });
    it("71-clear flag, no device id, offline, utm", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true, "?cly_device_id=someID2", true);
            setURLCheck("someID2");
        });
    });
    it("72-clear flag, with device id, offline, utm", () => {
        hp.haltAndClearStorage(() => {
            initMain("customID3", true, "?cly_device_id=someID3", true);
            setURLCheck("someID3");
        });
    });

    // ---- change_id/offline pairs with clear flag (tests 73-80, == 9-16 with clear) ----
    it("73-clear flag, no device id, change_id online", () => {
        changeFlowTest({ initType: 1, changeTo: "storedID", postDirect: "init" });
    });
    it("74-clear flag, no device id, then offline + change_id", () => {
        changeFlowTest({ initType: 1, offlineBefore: true, changeTo: "newID", postDirect: "init", postAfterOffline: true, queueAfter: true });
    });
    it("75-clear flag, device id, change_id online", () => {
        changeFlowTest({ deviceId: "initID", initType: 0, initId: "initID", changeTo: "storedID", postDirect: "init" });
    });
    it("76-clear flag, device id, then offline + change_id", () => {
        changeFlowTest({ deviceId: "initID", initType: 0, initId: "initID", offlineBefore: true, changeTo: "storedID", postDirect: "init", postAfterOffline: true, queueAfter: true });
    });
    it("77-clear flag, no device id, offline init, change_id", () => {
        changeFlowTest({ offline: true, initType: 2, initId: "[CLY]_temp_id", changeTo: "storedID", postDirect: "changed", queueAfter: true });
    });
    it("78-clear flag, no device id, offline init, then offline + change_id", () => {
        changeFlowTest({ offline: true, initType: 2, initId: "[CLY]_temp_id", offlineBefore: true, changeTo: "storedID", postDirect: "changed", queueAfter: true });
    });
    it("79-clear flag, utm, change_id online", () => {
        changeFlowTest({ utm: "?cly_device_id=someID", initType: 3, initId: "someID", changeTo: "storedID", postDirect: "init" });
    });
    it("80-clear flag, utm, then offline + change_id", () => {
        changeFlowTest({ utm: "?cly_device_id=someID", initType: 3, initId: "someID", offlineBefore: true, changeTo: "storedID", postDirect: "init", postAfterOffline: true, queueAfter: true });
    });
});
