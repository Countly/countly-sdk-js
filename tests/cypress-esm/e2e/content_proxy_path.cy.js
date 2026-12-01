/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
//
// MODERN-ESM port of the 26.1.3 content proxy e2e. A spec-local transport
// returns a foreign-origin content URL, exactly like a server unaware it is
// behind a reverse proxy; the content plugin must rebase it onto cfg.url and
// append provided_url.
import { createClient, content } from 'countly-sdk-javascript/browser';
import { memoryStorage } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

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

describe("Content proxy path rebasing (modern ESM)", () => {
    it("rebases the iframe src onto cfg.url and appends the encoded provided_url path", () => {
        hp.haltAndClearStorage(() => {
            const client = createClient({
                appKey: "TEST_APP_KEY",
                url: "https://your.domain.count.ly/reverse-proxy/countly",
                storage: memoryStorage(),
                transport: contentTransport(),
                botDetection: false,
            }).use(content());
            client.content.enterContentZone();
            cy.wait(6000).then(() => {
                const iframe = document.getElementById("cly-content-iframe");
                expect(iframe, "content iframe should be created").to.exist;
                expect(iframe.getAttribute("src")).to.eq(
                    "https://your.domain.count.ly/reverse-proxy/countly/_external/content"
                    + "?id=111&uid=tester&app_id=222&provided_url=%2Freverse-proxy%2Fcountly"
                );
            });
        });
    });
});
