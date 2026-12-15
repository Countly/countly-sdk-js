/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

/**
 * Starts the SDK without sending anything
 * @param {Object=} extraConf - more init options
 */
function initMain(extraConf) {
    var conf = {
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true
    };
    if (extraConf) {
        for (var k in extraConf) {
            conf[k] = extraConf[k];
        }
    }
    Countly.init(conf);
}

/**
 * Reads the performance traces that wait to be sent
 * @param {Function} cb - called with their requests
 */
function withApmRequest(cb) {
    cy.fetch_local_request_queue().then((rq) => {
        var apmReqs = rq.filter((r) => typeof r.apm !== "undefined");
        cb(apmReqs);
    });
}

describe("APM report_trace tests", () => {
    it("reports a well-formed apm= trace and preserves the wire shape", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            var trace = {
                type: "network",
                name: "/api/checkout",
                stz: 1700000000000,
                etz: 1700000000450,
                apm_metrics: { responseTime: 450, firstByte: 120 }
            };
            Countly.report_trace(trace);
            cy.wait(500).then(() => {
                withApmRequest((apmReqs) => {
                    expect(apmReqs.length, "exactly one apm request").to.equal(1);
                    var apm = JSON.parse(apmReqs[0].apm);
                    // the fields arrive as they were reported
                    expect(apm.type).to.equal("network");
                    expect(apm.name).to.equal("/api/checkout");
                    expect(apm.stz).to.equal(1700000000000);
                    expect(apm.etz).to.equal(1700000000450);
                    expect(apm.apm_metrics).to.eql({ responseTime: 450, firstByte: 120 });
                    // timestamp mirrors stz; hour/dow are always present and in range
                    expect(apm.timestamp).to.equal(1700000000000);
                    expect(apm.hour).to.be.within(0, 23);
                    expect(apm.dow).to.be.within(0, 6);
                });
            });
        });
    });

    it("does not report when a required property is missing (apm_attr optional)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // missing stz -> rejected with a warning, no request
            Countly.report_trace({ type: "device", name: "load", etz: 5, apm_metrics: {} });
            // fully-formed but without the optional apm_attr -> accepted
            Countly.report_trace({ type: "device", name: "view-load", stz: 10, etz: 20, apm_metrics: { total: 10 } });
            cy.wait(500).then(() => {
                withApmRequest((apmReqs) => {
                    expect(apmReqs.length, "only the valid trace lands").to.equal(1);
                    var apm = JSON.parse(apmReqs[0].apm);
                    expect(apm.name).to.equal("view-load");
                    expect(apm.type).to.equal("device");
                });
            });
        });
    });

    it("gates on apm consent when require_consent is on", () => {
        hp.haltAndClearStorage(() => {
            initMain({ require_consent: true });
            // no apm consent yet -> no request
            Countly.report_trace({ type: "network", name: "/a", stz: 1, etz: 2, apm_metrics: { d: 1 } });
            cy.wait(300).then(() => {
                withApmRequest((apmReqs) => {
                    expect(apmReqs.length, "no request without consent").to.equal(0);
                    // grant consent, then it should land
                    Countly.add_consent("apm");
                    Countly.report_trace({ type: "network", name: "/b", stz: 3, etz: 9, apm_metrics: { d: 6 } });
                    cy.wait(400).then(() => {
                        withApmRequest((apmReqs2) => {
                            expect(apmReqs2.length, "request after consent").to.equal(1);
                            expect(JSON.parse(apmReqs2[0].apm).name).to.equal("/b");
                        });
                    });
                });
            });
        });
    });
});
