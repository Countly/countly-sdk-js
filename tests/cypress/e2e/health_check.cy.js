/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initMain() {
    Countly.init({
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true
    });
}

describe("Health Check tests", () => {
    it("Check if health check is sent at the beginning", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            cy.intercept("POST", "https://your.domain.count.ly/i").as("postXhr");
            cy.wait("@postXhr").then((xhr) => {
                const body = xhr.request.body;
                const params = new URLSearchParams(body);

                const hcParam = params.get("hc");
                const hcParamObj = JSON.parse(decodeURIComponent(hcParam));
                // wl:1 — `test_mode:true` legitimately emits exactly one WARNING at
                // init: `initialize, test_mode:[true], request queue won't be processed`
                // (logging-revision, mirroring the legacy web SDK which
                // logs test_mode at WARNING; locked by tests/unit/core/init-logs.test.js
                // "logs test_mode at WARNING"). Per the health-check model that warning
                // ticks `wl` BEFORE the level filter, so a clean test_mode init reports
                // wl:1. (The countly-sdk-js port asserted wl:0 because the legacy SDK did
                // not count its test_mode log toward wl.)
                expect(hcParamObj).to.eql({ el: 0, wl: 1, sc: -1, em: "", bom: 0, cbom: 0 });

                const metricsParam = params.get("metrics");
                expect(metricsParam).to.equal("{\"_app_version\":\"0.0\",\"_ua\":\"abcd\"}");

                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                });
            });
        });
    });
    it("Check no health check is sent in offline mode", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode: true,
                offline_mode: true
            });

            cy.intercept("POST", "https://your.domain.count.ly/i").as("postXhr");
            cy.get('@postXhr').should('not.exist');
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });
});
