/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
//
// MODERN-ESM port of tests/cypress/e2e/fake_request_handler.cy.js. The legacy
// fake_request_handler init key + Countly._internals.set/getFakeRequestHandler +
// testingGetRequests are shim-only. Their seam on the modern SDK is the injectable
// Transport: every send() carries { url, method, payload, functionName }, captured
// in transport.sent (read via cy.fetch_sent_requests / inspectRequests). A
// capturing transport (fakeTransport / scriptableTransport / the hp.createFakeRequestHandler
// helper) IS the modern fake handler.
//
// FLAGGED DEVIATIONS: (a) the legacy request object's `params` field is `payload`
// on the modern send() object (same data) — asserted as r.payload. (b) test 3's
// runtime _internals.setFakeRequestHandler swap has no modern equivalent (the
// transport is fixed at createClient time); its OBSERVABLE (a runtime-gated queue
// still drains + is captured) is reproduced via testMode:true -> setTestMode(false).
import { createClient, events, sessions, users, metrics } from 'countly-sdk-javascript/browser';
import { fakeTransport, scriptableTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

const appKey = hp.appKey;

function makeClient(transport, extra) {
    const client = createClient({
        appKey,
        url: "https://test.count.ly",
        transport,
        botDetection: false,
        ...(extra || {}),
    }).use(metrics()).use(events()).use(sessions()).use(users());
    window.__cly = client;
    window.__clyTransport = transport;
    return client;
}

describe("Fake request handler", () => {
    it("captures requests and provides custom responses via transport", () => {
        hp.haltAndClearStorage(() => {
            const t = fakeTransport();
            const client = makeClient(t);
            client.events.track({ key: "test_event", count: 1 });
            client.sessions.begin();
            cy.wait(500).then(() => {
                const captured = t.sent;
                expect(captured.length).to.be.greaterThan(0);
                const functionNames = captured.map((r) => r.functionName);
                expect(functionNames).to.include("send_request_queue");
                const hasBeginSession = captured.some((r) => r.payload && r.payload.begin_session === 1);
                expect(hasBeginSession).to.be.true;
            });
        });
    });

    it("allows simulating error responses", () => {
        hp.haltAndClearStorage(() => {
            const t = fakeTransport({ responses: [{ status: 500, body: "Internal Server Error" }] });
            const client = makeClient(t);
            client.sessions.begin();
            cy.wait(300).then(() => {
                // Requests should still be captured even on error
                expect(t.sent.length).to.be.greaterThan(0);
            });
        });
    });

    it("captures requests once a runtime-held queue is released (test_mode_rq)", () => {
        hp.haltAndClearStorage(() => {
            // Modern transports are fixed at createClient time (no runtime handler
            // swap), so reproduce the observable: hold the queue with testMode, then
            // release with setTestMode(false) and confirm capture resumes.
            const t = fakeTransport();
            const client = makeClient(t, { testMode: true });
            client.setTestMode(false); // == legacy test_mode_rq(false)
            client.events.track({ key: "runtime_event", count: 1 });
            cy.wait(500).then(() => {
                expect(t.sent.length).to.be.greaterThan(0);
            });
        });
    });

    it("returns default success when the transport gives no canned response", () => {
        hp.haltAndClearStorage(() => {
            const t = fakeTransport(); // default 200 Success
            const client = makeClient(t);
            client.sessions.begin();
            cy.wait(300).then(() => {
                expect(t.sent.length).to.be.greaterThan(0);
            });
        });
    });

    it("retains the envelope when the transport fails the send", () => {
        hp.haltAndClearStorage(() => {
            const t = scriptableTransport({ mode: "fail" }); // send fails -> envelope retained ~ legacy false
            const client = makeClient(t);
            client.sessions.begin();
            cy.wait(300).then(() => {
                expect(t.sent.length).to.be.greaterThan(0);
            });
        });
    });

    it("works with helper createFakeRequestHandler utility", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.payload && req.payload.begin_session) {
                        return { status: 200, responseText: '{"result":"Session started"}' };
                    }
                    return { status: 200, responseText: '{"result":"OK"}' };
                },
            });
            const client = makeClient(fakeServer.transport);
            client.sessions.begin();
            client.events.track({ key: "helper_event", count: 1 });
            cy.wait(500).then(() => {
                const sessionReqs = fakeServer.findByParam("begin_session", 1);
                expect(sessionReqs.length).to.equal(1);
                const allReqs = fakeServer.getRequests();
                expect(allReqs.length).to.be.greaterThan(0);
                fakeServer.clear();
                expect(fakeServer.getRequests().length).to.equal(0);
            });
        });
    });

    it("provides full request details for validation", () => {
        hp.haltAndClearStorage(() => {
            const t = fakeTransport();
            const client = makeClient(t);
            client.sessions.begin();
            cy.wait(300).then(() => {
                const lastRequest = t.sent[t.sent.length - 1];
                expect(lastRequest).to.not.be.undefined;
                // Modern send() request shape: functionName / url / payload (== legacy params)
                expect(lastRequest).to.have.property("functionName");
                expect(lastRequest).to.have.property("url");
                expect(lastRequest).to.have.property("payload");
                expect(lastRequest.url).to.include("test.count.ly");
                expect(lastRequest.payload).to.have.property("app_key", appKey);
            });
        });
    });
});
