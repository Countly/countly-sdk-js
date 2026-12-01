/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
//
// MODERN-ESM port of tests/cypress/e2e/content_filter.cy.js. The modern content
// plugin implements the exact filter contract: enterContentZone(filter) fetches
// /o/sdk/content, parses the response html URL's query string into a params
// object, and calls filter(params) — returning false vetoes display. Instead of
// the legacy :9000 server, a spec-local transport (the same {sent, send, destroy}
// contract as fakeTransport) returns the canned content body for /o/sdk/content.
//
// DEVIATION (flagged): the legacy test 2 delivered the filter via
// Countly.q.push(["content.enterContentZone", filter]) — the pre-init async
// command queue is a legacy-shim-only API with no createClient() equivalent, so
// test 2 ports as a direct enterContentZone() call with the identical assertions.
import { createClient, content } from 'countly-sdk-javascript/browser';
import { memoryStorage } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

// Transport that serves the legacy :9000 /o/sdk/content response body.
function contentTransport() {
    const sent = [];
    return {
        get sent() { return sent; },
        async send(req) {
            sent.push(req);
            if (req.url && req.url.indexOf('/o/sdk/content') !== -1) {
                return {
                    ok: true, status: 200, durationMs: 0,
                    body: JSON.stringify({
                        html: 'http://test/_external/content?id=111&uid=tester&app_id=222',
                        geo: { l: { x: 282, y: 56, w: 303, h: 300 }, p: { x: 62, y: 325.5, w: 288, h: 216 } },
                    }),
                };
            }
            return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
        },
        destroy() {},
    };
}

let client, transport;
function initMain() {
    transport = contentTransport();
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        storage: memoryStorage(),
        transport,
        botDetection: false,
    }).use(content());
    window.__cly = client;
    window.__clyTransport = transport;
}

function assertParams(filterParams) {
    expect(filterParams.length).to.be.greaterThan(0);
    expect(filterParams[0]).to.have.property("id");
    expect(filterParams[0]["id"]).to.equal("111");
    expect(filterParams[0]).to.have.property("uid");
    expect(filterParams[0]["uid"]).to.equal("tester");
    expect(filterParams[0]).to.have.property("app_id");
    expect(filterParams[0]["app_id"]).to.equal("222");
}

describe("Content Filter Tests", () => {
    it("Correctly provides params", () => {
        hp.haltAndClearStorage(() => {
            const filterParams = [];
            initMain();
            client.content.enterContentZone((params) => { filterParams.push(params); return false; });
            cy.wait(5000).then(() => {
                assertParams(filterParams);
            });
        });
    });

    it("Correctly provides params (was params_async; Countly.q is shim-only -> direct call)", () => {
        hp.haltAndClearStorage(() => {
            const filterParams = [];
            initMain();
            client.content.enterContentZone((params) => { filterParams.push(params); return false; });
            cy.wait(5000).then(() => {
                assertParams(filterParams);
            });
        });
    });
});
