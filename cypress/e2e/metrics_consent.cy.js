/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

// starts the SDK with consent required and the given consents, keeps queued requests and records the direct ones
function initWithConsents(consents, direct) {
    Countly.init({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true,
        require_consent: true,
        consents: consents,
        fake_request_handler: (req) => {
            direct.push(req);
            if (req.functionName === "fetch_remote_config_explicit") {
                return { status: 200, responseText: "{\"color\":\"red\"}" };
            }
            return { status: 200, responseText: "{\"result\":\"Success\"}" };
        }
    });
}

function metricKeys(request) {
    return Object.keys(JSON.parse(request.metrics || "{}")).sort();
}

describe("The metrics consent", () => {
    it("lets a session start carry the device metrics, and without it the request carries only _ua", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions"], []);
            Countly.begin_session();
            cy.wait(1500).then(() => {
                var begins = hp.waitingQueues().requestQ.filter((r) => r.begin_session);
                expect(begins).to.have.length(1);
                // the evidence that automation drives the test browser needs only the sessions consent
                expect(metricKeys(begins[0])).to.deep.equal(["_agent", "_ua"]);
            });
        });
    });

    it("gives a session start the device metrics with both the sessions and the metrics consent", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions", "metrics"], []);
            Countly.begin_session();
            cy.wait(1500).then(() => {
                var begins = hp.waitingQueues().requestQ.filter((r) => r.begin_session);
                expect(begins).to.have.length(1);
                expect(metricKeys(begins[0])).to.include.members(["_app_version", "_resolution", "_ua"]);
            });
        });
    });

    it("lets a remote config fetch carry the device metrics only with the metrics consent", () => {
        var direct = [];
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions", "remote-config"], direct);
            cy.wait(1200).then(() => {
                Countly.fetch_remote_config();
                Countly.add_consent("metrics");
                Countly.fetch_remote_config();
                var fetches = direct.filter((r) => r.functionName === "fetch_remote_config_explicit");
                expect(fetches).to.have.length(2);
                expect(metricKeys(fetches[0].params)).to.deep.equal(["_agent", "_ua"]);
                expect(metricKeys(fetches[1].params)).to.include.members(["_app_version", "_resolution", "_ua"]);
            });
        });
    });

    it("lets the health check carry _app_version only with the metrics consent", () => {
        var direct = [];
        hp.haltAndClearStorage(() => {
            initWithConsents([], direct);
            cy.wait(1500).then(() => {
                var checks = direct.filter((r) => r.functionName === "[healthCheck]");
                expect(checks).to.have.length(1);
                expect(metricKeys(checks[0].params)).to.deep.equal(["_ua"]);
            });
        });
    });

    it("is one of Countly.features, so add_all_consents gives it", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents([], []);
            expect(Countly.features).to.include("metrics");
            expect(Countly.check_consent("metrics")).to.equal(false);
            Countly.add_all_consents();
            expect(Countly.check_consent("metrics")).to.equal(true);
        });
    });
});
