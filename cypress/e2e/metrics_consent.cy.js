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

function waitingBegins() {
    return hp.waitingQueues().requestQ.filter((r) => r.begin_session);
}

function lastConsentRequest() {
    return JSON.parse(hp.waitingQueues().requestQ.filter((r) => r.consent).pop().consent);
}

describe("The metrics consent", () => {
    it("follows the sessions consent while the site has not named it, so a session start carries the device metrics", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents([], []);
            expect(Countly.check_consent("metrics")).to.equal(false);
            Countly.add_consent(["sessions", "events"]);
            expect(Countly.check_consent("metrics")).to.equal(true);
            Countly.begin_session();
            cy.wait(1500).then(() => {
                expect(waitingBegins()).to.have.length(1);
                expect(metricKeys(waitingBegins()[0])).to.include.members(["_app_version", "_resolution", "_ua"]);
                expect(lastConsentRequest()).to.include({ sessions: true, events: true, metrics: true, views: false });
                Countly.remove_consent("sessions");
                expect(Countly.check_consent("metrics")).to.equal(false);
            });
        });
    });

    it("is the site's own decision once it removes it, and then a session start carries only _ua and _agent", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions"], []);
            Countly.remove_consent("metrics");
            Countly.begin_session();
            cy.wait(1500).then(() => {
                expect(waitingBegins()).to.have.length(1);
                // the evidence that automation drives the test browser needs only the sessions consent
                expect(metricKeys(waitingBegins()[0])).to.deep.equal(["_agent", "_ua"]);
                expect(lastConsentRequest()).to.include({ sessions: true, metrics: false });
                Countly.remove_consent("sessions");
                Countly.add_consent("sessions");
                expect(Countly.check_consent("metrics"), "no longer follows the sessions consent").to.equal(false);
            });
        });
    });

    it("waits for its own group when the site lists it in one, also after the sessions consent", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions"], []);
            Countly.group_features({ details: ["metrics", "location"] });
            expect(Countly.check_consent("metrics")).to.equal(false);
            Countly.add_consent("sessions");
            expect(Countly.check_consent("metrics")).to.equal(false);
            Countly.add_consent("details");
            expect(Countly.check_consent("metrics")).to.equal(true);
        });
    });

    it("leaves its name to a group of the site that is called metrics, and goes with it", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents([], []);
            Countly.group_features({ metrics: ["sessions", "events"], other: "views" });
            Countly.add_consent("metrics");
            expect(["metrics", "sessions", "events", "views"].map(Countly.check_consent)).to.deep.equal([true, true, true, false]);
            Countly.begin_session();
            cy.wait(1500).then(() => {
                expect(metricKeys(waitingBegins()[0])).to.include.members(["_app_version", "_resolution", "_ua"]);
                expect(lastConsentRequest()).to.include({ sessions: true, events: true, metrics: true, views: false });
                Countly.remove_consent("metrics");
                expect(["sessions", "events"].map(Countly.check_consent)).to.deep.equal([false, false]);
            });
        });
    });

    it("can be a group of the site that lists itself, which then has only its other members", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents([], []);
            Countly.group_features({ metrics: ["events", "metrics"], other: "other" });
            Countly.add_consent("metrics");
            expect(["metrics", "events", "sessions"].map(Countly.check_consent)).to.deep.equal([true, true, false]);
            Countly.remove_consent("metrics");
            expect(Countly.check_consent("events")).to.equal(false);
            cy.wait(1500).then(() => {
                expect(lastConsentRequest()).to.include({ events: false, metrics: false });
            });
        });
    });

    it("is not named by a call for every feature, so it goes on to follow the sessions consent", () => {
        var before = ["sessions", "events", "views", "scrolls", "clicks", "forms", "crashes", "attribution", "users", "star-rating", "location", "apm", "feedback", "remote-config", "content", "push", "session-replay"];
        hp.haltAndClearStorage(() => {
            initWithConsents([], []);
            Countly.add_consent(Countly.features);
            expect(Countly.check_consent("metrics")).to.equal(true);
            Countly.remove_consent(before);
            expect(Countly.check_any_consent(), "after a removal by the names that a site knows").to.equal(false);
            Countly.remove_consent(Countly.features);
            Countly.add_consent(before);
            expect(Countly.check_consent("metrics")).to.equal(true);
        });
    });

    it("follows the sessions consent of the next user after a device ID change without merge", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions"], []);
            Countly.change_id("next_user", false);
            expect(Countly.check_consent("metrics")).to.equal(false);
            Countly.add_consent("sessions");
            expect(Countly.check_consent("metrics")).to.equal(true);
        });
    });

    it("gives a session start the device metrics when the site gives both consents", () => {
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
            initWithConsents(["remote-config"], direct);
            cy.wait(1200).then(() => {
                Countly.fetch_remote_config();
                Countly.add_consent("metrics");
                Countly.fetch_remote_config();
                var fetches = direct.filter((r) => r.functionName === "fetch_remote_config_explicit");
                expect(fetches).to.have.length(2);
                expect(metricKeys(fetches[0].params)).to.deep.equal(["_ua"]);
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

    it("lets recordMetrics send the device metrics, and without it the call is ignored", () => {
        hp.haltAndClearStorage(() => {
            initWithConsents(["sessions"], []);
            Countly.remove_consent("metrics");
            Countly.recordMetrics({ _store: "refused" });
            Countly.add_consent("metrics");
            Countly.recordMetrics({ _store: "given" });
            cy.wait(1500).then(() => {
                var stores = hp.waitingQueues().requestQ.map((r) => JSON.parse(r.metrics)._store).filter((store) => store);
                expect(stores).to.deep.equal(["given"]);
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
