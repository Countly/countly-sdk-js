/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/web_worker_requests.cy.js. Runs the modern
// SDK inside a module Web Worker (see test_workers/worker_requests.esm.js).
//
// The legacy spec caught the worker's outbound requests with
// cy.intercept("GET","**/i?**") and asserted on the parsed query string. The ESM
// harness has no real network, so the worker drives a DRAINING fakeTransport and
// marshals the captured sent requests back over postMessage; this spec asserts
// the SAME per-request params on those captured payloads. The one intentional
// strengthening the deterministic capture allows over the flaky live intercept:
// we assert all 4 expected /i request types were actually seen (the legacy spec
// only terminated the worker when they arrived, without a final assertion).
//
//   legacy                                    modern
//   ---------------------------------------   ------------------------------------------
//   cy.intercept("GET","**/i?**")             worker posts inspectRequests(transport).sent
//   turnSearchStringToObject(url querystring) toParams(payload)  (JSON-parse each value)
//
// The modern SDK sends POST /i (not GET) and additionally emits a /o/sdk
// server-config request the legacy SDK did not — the /i filter below scopes to
// the ingestion endpoint exactly as the legacy "**/i?**" glob did.
import { check_commons } from "../support/helper";

const myEvent = {
    key: "buttonClick",
    segmentation: {
        id: "id"
    }
};

// Structured-payload analog of the legacy turnSearchStringToObject: the modern
// fakeTransport captures a STRUCTURED payload (metrics/events already objects,
// hc/av as JSON strings). JSON-parse each value where possible (av "0.0" -> 0,
// hc string -> object), else keep the raw string (device_id, sdk_name, ...), so
// the resulting object matches the exact shape the legacy query-string parse
// produced — letting check_commons + the assertions below run VERBATIM.
const tryParse = (v) => {
    if (typeof v !== "string") return v;
    try { return JSON.parse(v); } catch (e) { return v; }
};
const toParams = (payload) => {
    const o = {};
    for (const k in payload) o[k] = tryParse(payload[k]);
    return o;
};

describe("Web Worker Request Intercepting Tests", () => {
    it("SDK able to send requests for most basic calls", () => {
        // create a worker
        const myWorker = new Worker("../../test_workers/worker_requests.esm.js", { type: "module" });

        let sent;
        myWorker.onmessage = function(e) {
            sent = e.data.sent; // array of captured { url, method, payload }
            myWorker.terminate(); // terminate worker
        };

        // send an event to worker
        myWorker.postMessage({ data: myEvent, type: "event" });
        myWorker.postMessage({ data: "begin_session", type: "session" });
        myWorker.postMessage({ data: "end_session", type: "session" });
        myWorker.postMessage({ data: "home_page", type: "view" });

        // ask the worker to marshal back what it sent
        myWorker.postMessage({ data: "requests", type: "get" });

        cy.wait(4000).then(() => {
            // scope to the ingestion endpoint, exactly as the legacy
            // cy.intercept("GET","**/i?**") did (excludes the modern /o/sdk request)
            const iRequests = sent.filter((r) => r.url.endsWith("/i"));

            // we expect 4 requests: begin_session, end_session, healthcheck, event(event includes view and buttonClick)
            let expectedRequests = 4;
            for (const request of iRequests) {
                const paramsObject = toParams(request.payload);

                // check common params
                check_commons(paramsObject);

                if (paramsObject.hc) {
                    // check hc params types, values can change
                    assert.isTrue(typeof paramsObject.hc.el === "number");
                    assert.isTrue(typeof paramsObject.hc.wl === "number");
                    assert.isTrue(typeof paramsObject.hc.sc === "number");
                    assert.isTrue(typeof paramsObject.hc.em === "string");
                    expectedRequests--;
                }
                else if (paramsObject.events) {
                    // check event params with accordance to event sent (myEvent above)
                    for (const eventInRequest of paramsObject.events) {
                        if (eventInRequest.key === "[CLY]_view") { // view event
                            expect(eventInRequest.segmentation.name).to.equal("home_page");
                            expect(eventInRequest.segmentation.visit).to.equal(1);
                            expect(eventInRequest.segmentation.start).to.equal(1);
                            expect(eventInRequest.segmentation.view).to.equal("web_worker");
                            expect(eventInRequest.pvid).to.equal("");
                        }
                        else { // buttonClick event
                            expect(eventInRequest.key).to.equal(myEvent.key);
                            expect(eventInRequest.segmentation).to.deep.equal(myEvent.segmentation);
                            assert.isTrue(eventInRequest.cvid === "");
                        }
                        assert.isTrue(eventInRequest.count === 1);
                        expect(eventInRequest.id).to.be.ok;
                        expect(eventInRequest.id.toString().length).to.equal(21);
                        expect(eventInRequest.timestamp).to.be.ok;
                        expect(eventInRequest.timestamp.toString().length).to.equal(13);
                        expect(eventInRequest.hour).to.be.within(0, 23);
                        expect(eventInRequest.dow).to.be.within(0, 7);
                    }
                    expectedRequests--;
                }
                else if (paramsObject.begin_session === 1) { // check metrics
                    expect(paramsObject.metrics._app_version).to.equal("0.0");
                    expect(paramsObject.metrics._ua).to.equal("abcd");
                    assert.isTrue(typeof paramsObject.metrics._locale === "string");
                    expectedRequests--;
                }
                else if (paramsObject.end_session === 1) { // check metrics and session_duration
                    expect(paramsObject.metrics._ua).to.equal("abcd");
                    expect(paramsObject.session_duration).to.be.above(-1);
                    expectedRequests--;
                }
            }
            expect(expectedRequests, "all 4 expected /i request types seen").to.equal(0);
        });
    });
});
