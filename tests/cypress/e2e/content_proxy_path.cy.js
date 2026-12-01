/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
//
// Shim-API port of the 26.1.3 content proxy e2e. The :9000 test server
// (cypress.config.js) answers /o/sdk/content with a foreign-origin URL; the
// content plugin (via the shim) rebases it onto the proxied url + provided_url.
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

describe("Content proxy path rebasing (shim)", () => {
    afterEach(() => {
        cy.task("stopServer");
    });

    it("rebases the iframe src onto the SDK url and appends the encoded provided_url path", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 0);
            cy.task("startServer");
            Countly.init({
                app_key: "TEST_APP_KEY",
                url: "http://localhost:9000/countly",
                debug: true,
            });
            Countly.content.enterContentZone();
            cy.wait(6000).then(() => {
                var iframe = document.getElementById("cly-content-iframe");
                expect(iframe, "content iframe should be created").to.exist;
                expect(iframe.getAttribute("src")).to.eq(
                    "http://localhost:9000/countly/_external/content"
                    + "?id=111&uid=tester&app_id=222&provided_url=%2Fcountly"
                );
            });
        });
    });
});
