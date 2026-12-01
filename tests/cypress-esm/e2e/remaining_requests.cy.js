/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/remaining_requests.cy.js. One-to-one SDK
// mapping (test logic/assertions unchanged):
//
//   legacy (shim)                          modern (createClient + plugins)
//   ------------------------------------   --------------------------------------------
//   Countly.init({...})                    createClient({...}).use(events()).use(sessions()).use(orientation())
//   app_version: "1.0"                     appVersion: "1.0"
//   test_mode: <bool>                      testMode: <bool>
//   Countly.begin_session()                client.sessions.begin()
//   Countly.end_session(undefined, true)   client.sessions.end(undefined)   (legacy 2nd arg = force; force end, no cookie/asUpdate branch here)
//   Countly.change_id("newID")             client.changeDeviceID("newID", { merge: false })  (single-arg legacy change_id is NON-merge)
//   _internals.getLocalQueues().eventQ     -> cy.fetch_local_event_queue()  (snapshotQueues().eq)
//   _internals.getLocalQueues().requestQ   -> cy.fetch_local_request_queue() (snapshotQueues().rq, wire-mapped)
//   _internals.testingGetRequests()        -> cy.fetch_sent_requests()      (fakeTransport sent log; .params -> .payload)
//
// orientation() is MANDATORY: it is the sole source of the [CLY]_orientation
// event the spec asserts (fires on SESSION_BEGAN). Test 1 runs test_mode:false so
// the queue drains to the transport; the legacy spec used a non-existent domain
// (sends fail, queue retained, attempts still recorded with rr stamped), which we
// reproduce with a failing fakeTransport (alwaysOk:false records each attempt but
// returns ok:false). The 3 sent requests the legacy test counts are the init-time
// direct sends + the first queue drain: [server_config, healthCheck,
// send_request_queue(begin_session, rr=3)]. end_session/events never send (the
// post-failure fail-cooldown) so all 3 stay queued. SBS is therefore left ENABLED
// (server_config is one of the 3 counted sends — it goes through the transport).
import { createClient, events, sessions, orientation } from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper.js");

let client, transport;
function initMain(shouldStopRequests, txOpts) {
    transport = fakeTransport(txOpts || { alwaysOk: true });
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        appVersion: "1.0",
        testMode: shouldStopRequests,
        transport,
    }).use(events()).use(sessions()).use(orientation());
    window.__cly = client;
    window.__clyTransport = transport;
}
const av = "1.0";
describe("Remaining requests tests ", () => {
    it("Checks the requests for rr", () => {
        hp.haltAndClearStorage(() => {
            // test_mode:false -> queue drains; failing transport keeps the 3 queued
            // (legacy fake-domain parity) while still recording each send attempt.
            initMain(false, { alwaysOk: false });
            client.sessions.begin();
            client.sessions.end(undefined);

            cy.wait(1000).then(() => {
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(0);
                });
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(3);
                    expect(rq[0]["begin_session"]).to.equal(1);
                    expect(rq[1]["end_session"]).to.equal(1);
                    expect(JSON.parse(rq[2]["events"])[0].key).to.equal("[CLY]_orientation");
                });
                cy.fetch_sent_requests().then((requests) => {
                    // The 3 sent: [server_config, healthCheck, send_request_queue].
                    // Only the queue drain (begin_session) carries rr (=3, the queue
                    // length at send); the two init-time direct sends have none.
                    expect(requests.length).to.equal(3);
                    expect(requests[0].payload["rr"]).to.equal(undefined);
                    expect(requests[1].payload["rr"]).to.equal(undefined);
                    expect(requests[2].payload["rr"]).to.equal(3);
                    expect(requests[2].payload["av"]).to.equal(av);
                });
            });
        });
    });
    it("No rr if no request was made to the server", () => {
        hp.haltAndClearStorage(() => {
            initMain(true);

            // Create a session and end it
            client.sessions.begin();
            client.sessions.end(undefined);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(3);
                expect(rq[0].rr).to.equal(undefined);
                expect(rq[1].rr).to.equal(undefined);
                expect(rq[2].rr).to.equal(undefined);

                // Change ID
                client.changeDeviceID("newID", { merge: false });
                cy.fetch_local_request_queue().then((rq2) => {
                    // We expect 4 requests in queue: begin_session, end_session, orientation and change ID
                    cy.log(rq2);
                    expect(rq2.length).to.equal(4);
                    expect(rq2[0].rr).to.equal(undefined);
                    expect(rq2[1].rr).to.equal(undefined);
                    expect(rq2[2].rr).to.equal(undefined);
                    expect(rq2[3].rr).to.equal(undefined);
                });
            });
        });
    });
});
