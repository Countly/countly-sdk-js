/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/health_check.cy.js. The init health-check
// is a DIRECT send (functionName '[healthCheck]'), not a queued request, so we
// inspect the transport (fetch_sent_requests) rather than snapshotQueues.
//
//   cy.intercept POST /i + parse hc  ->  fetch_sent_requests() find '[healthCheck]'
//   offline_mode: true               ->  offlineMode: true (suppresses direct sends)
//
// appVersion:"0.0" mirrors the legacy shim default (shim.js); the modern core
// does NOT auto-default app_version, so we set it explicitly to match the wire.
import { createClient } from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

let client, transport;
function initMain(extra) {
    transport = fakeTransport({ alwaysOk: true });
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        appVersion: "0.0",
        testMode: true,
        transport,
        ...(extra || {}),
    });
    window.__cly = client;
    window.__clyTransport = transport;
}

const parseMaybe = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const findHC = (sent) => sent.find((r) =>
    r.functionName === '[healthCheck]' || (r.payload && r.payload.hc !== undefined));

describe("Health Check tests", () => {
    it("Check if health check is sent at the beginning", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            cy.fetch_sent_requests(600).then((sent) => {
                const hc = findHC(sent);
                expect(hc, "health-check request").to.not.be.undefined;
                expect(parseMaybe(hc.payload.hc)).to.eql({ el: 0, wl: 1, sc: -1, em: "", bom: 0, cbom: 0 });
                const metrics = parseMaybe(hc.payload.metrics);
                expect(metrics._app_version).to.equal("0.0");
                expect(metrics._ua).to.equal("abcd");
            });
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });
    it("Check no health check is sent in offline mode", () => {
        hp.haltAndClearStorage(() => {
            initMain({ offlineMode: true });
            cy.fetch_sent_requests(600).then((sent) => {
                expect(findHC(sent), "no health-check under offline").to.be.undefined;
            });
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });
});
