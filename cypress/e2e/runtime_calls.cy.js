/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

/**
 * Starts the SDK with the given options, keeps the requests in the queue and collects the log lines
 * @param {Array} lines - collects "level message" lines
 * @param {Object} options - init options
 */
function initLogging(lines, options) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://example.count.ly",
        test_mode: true,
        test_mode_eq: true,
        log_listener: (message, level) => lines.push(level + " " + message)
    }, options || {}));
}

function logged(lines, level, text) {
    return lines.some((line) => line.indexOf(level + " [Countly] " + text) === 0);
}

/**
 * The waiting requests, once the client hints let them into the queue (within a second)
 * @param {Function} check - called with the waiting requests
 */
function afterQueue(check) {
    cy.wait(1500).then(() => check(hp.waitingQueues().requestQ));
}

describe("Clearing the crash breadcrumbs (clear_crash_breadcrumbs)", () => {
    it("removes the breadcrumbs recorded so far, so that the next error report carries only the later ones", () => {
        hp.haltAndClearStorage(() => {
            initLogging([]);
            Countly.add_log("opened the cart");
            Countly.add_log("logged out");
            Countly.clear_crash_breadcrumbs();
            Countly.add_log("logged in as another user");
            Countly.log_error(new Error("checkout failed"));
            afterQueue((rq) => {
                var crash = JSON.parse(rq.find((req) => req.crash).crash);
                expect(crash._logs).to.equal("logged in as another user");
            });
        });
    });

    it("changes nothing without breadcrumbs, and the health check counts the call as crashes / clear", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://example.count.ly",
                fake_request_handler: (req) => {
                    sent.push(req.params);
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.clear_crash_breadcrumbs();
            Countly.log_error(new Error("checkout failed"));
            cy.wait(1500).then(() => {
                var check = sent.filter((p) => p.hc).map((p) => JSON.parse(p.hc))[0];
                expect(check.fu.crashes).to.eql({ clear: 1, record: 1 });
                var crash = JSON.parse(sent.find((p) => p.crash).crash);
                expect(crash).to.not.have.property("_logs");
            });
        });
    });
});

describe("Consent in bulk (set_consent, add_all_consents, remove_all_consents, check_all_consents)", () => {
    function lastConsentState(rq) {
        var states = rq.filter((req) => req.consent).map((req) => JSON.parse(req.consent));
        return states[states.length - 1];
    }

    it("add_all_consents gives the consent of every feature, and the consent request says so", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { require_consent: true });
            Countly.add_all_consents();
            Countly.features.forEach((feature) => expect(Countly.check_consent(feature), feature).to.equal(true));
            cy.wait(2500).then(() => {
                var state = lastConsentState(hp.waitingQueues().requestQ);
                Countly.features.forEach((feature) => expect(state[feature], feature).to.equal(true));
            });
        });
    });

    it("remove_all_consents removes the consent of every feature, and the consent request says so", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { require_consent: true, consents: ["sessions", "events", "views"] });
            Countly.remove_all_consents();
            Countly.features.forEach((feature) => expect(Countly.check_consent(feature), feature).to.equal(false));
            cy.wait(2500).then(() => {
                var state = lastConsentState(hp.waitingQueues().requestQ);
                Countly.features.forEach((feature) => expect(state[feature], feature).to.equal(false));
            });
        });
    });

    it("set_consent gives the consent of the listed features with true and removes it with false", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { require_consent: true });
            Countly.set_consent(["events", "views"], true);
            expect(Countly.check_consent("events")).to.equal(true);
            expect(Countly.check_consent("views")).to.equal(true);
            Countly.set_consent("events", false);
            expect(Countly.check_consent("events")).to.equal(false);
            expect(Countly.check_consent("views")).to.equal(true);
            expect(Countly.check_consent("sessions")).to.equal(false);
        });
    });

    it("set_consent ignores a consent value that is not true or false, with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { require_consent: true, consents: ["events"] });
            Countly.set_consent("events", "no");
            Countly.set_consent("events");
            expect(Countly.check_consent("events")).to.equal(true);
            expect(lines.filter((line) => line.indexOf("warning [Countly] set_consent, ") === 0).length).to.equal(2);
        });
    });

    it("check_all_consents logs whether consent is required and the consent of every feature", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { require_consent: true, consents: ["events"] });
            expect(Countly.check_all_consents()).to.equal(undefined);
            var line = lines.find((l) => l.indexOf("info [Countly] check_all_consents, ") === 0);
            expect(line).to.contain("Consent required:[true]");
            expect(line).to.contain("events:[true]");
            expect(line).to.contain("views:[false]");
            Countly.features.forEach((feature) => expect(line).to.contain(feature + ":["));
        });
    });
});

describe("Location after init (set_location, disable_location_tracking)", () => {
    function ownRequests(rq) {
        return rq.filter((req) => req.begin_session === undefined && req.session_duration === undefined);
    }

    it("set_location replaces the location values, and with the session running sends them in a request of their own", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", city: "Berlin", ip_address: "198.51.100.1" });
            Countly.begin_session(true);
            Countly.set_location("US", "New York", "40.7128,-74.0060", null);
            Countly.session_duration(10);
            afterQueue((rq) => {
                var own = ownRequests(rq);
                expect(own.length).to.equal(1);
                expect(own[0].country_code).to.equal("US");
                expect(own[0].city).to.equal("New York");
                expect(own[0].location).to.equal("40.7128,-74.0060");
                expect(own[0]).to.not.have.property("ip_address");
                var update = rq.find((req) => req.session_duration === 10);
                expect(update.country_code).to.equal("US");
                expect(update).to.not.have.property("ip_address");
            });
        });
    });

    it("set_location before the session begins keeps the values for begin_session", () => {
        hp.haltAndClearStorage(() => {
            initLogging([]);
            Countly.set_location("FR", "Paris", null, null);
            Countly.begin_session();
            afterQueue((rq) => {
                expect(ownRequests(rq)).to.deep.equal([]);
                var begin = rq.find((req) => req.begin_session === 1);
                expect(begin.country_code).to.equal("FR");
                expect(begin.city).to.equal("Paris");
            });
        });
    });

    it("set_location uses only the values in the right form and warns about the others", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { country_code: "DE" });
            Countly.begin_session();
            Countly.set_location("germany", "Berlin", "north", "not an address");
            expect(logged(lines, "warning", "set_location, country_code")).to.equal(true);
            expect(logged(lines, "warning", "set_location, gps_coordinates")).to.equal(true);
            expect(logged(lines, "warning", "set_location, ip_address")).to.equal(true);
            expect(logged(lines, "warning", "set_location, city and country_code")).to.equal(true);
            afterQueue((rq) => {
                var own = ownRequests(rq);
                expect(own.length).to.equal(1);
                expect(own[0].city).to.equal("Berlin");
                expect(own[0]).to.not.have.property("country_code");
                expect(own[0]).to.not.have.property("location");
            });
        });
    });

    it("counts w770 in the health check when city and country code are not given together", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://example.count.ly",
                fake_request_handler: (req) => {
                    sent.push(req.params);
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.set_location(null, "Berlin");
            cy.wait(1500).then(() => {
                var check = sent.filter((p) => p.hc).map((p) => JSON.parse(p.hc))[0];
                expect(check.lc).to.have.property("w770", 1);
            });
        });
    });

    it("disable_location_tracking clears the values and sends a location erase request, and set_location with a value turns location back on", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", city: "Berlin" });
            Countly.begin_session(true);
            Countly.disable_location_tracking();
            Countly.session_duration(10);
            Countly.set_location("FR", "Paris", null, null);
            afterQueue((rq) => {
                var own = ownRequests(rq);
                expect(own.length).to.equal(2);
                expect(own[0].location).to.equal("");
                expect(own[0]).to.not.have.property("country_code");
                var update = rq.find((req) => req.session_duration === 10);
                expect(update.location).to.equal("");
                expect(update).to.not.have.property("city");
                expect(own[1].country_code).to.equal("FR");
                expect(own[1].city).to.equal("Paris");
                expect(own[1]).to.not.have.property("location");
            });
        });
    });

    it("while the server's lt is true, disable_location_tracking clears the values but sends no erase request", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", behavior_settings: { c: { lt: true } } });
            Countly.begin_session(true);
            Countly.disable_location_tracking();
            Countly.session_duration(10);
            afterQueue((rq) => {
                expect(ownRequests(rq)).to.deep.equal([]);
                var update = rq.find((req) => req.session_duration === 10);
                expect(update).to.not.have.property("country_code");
                expect(update).to.not.have.property("location");
            });
        });
    });

    it("without the location consent, set_location keeps the values but sends nothing", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { require_consent: true, consents: ["sessions"] });
            Countly.begin_session(true);
            Countly.set_location("US", "Boston", null, null);
            Countly.session_duration(10);
            afterQueue((rq) => {
                expect(ownRequests(rq).filter((req) => !req.consent)).to.deep.equal([]);
                var update = rq.find((req) => req.session_duration === 10);
                expect(update.location).to.equal("");
                expect(update).to.not.have.property("country_code");
            });
        });
    });

    it("when no session can begin, set_location sends the values in a request of their own right away", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { require_consent: true, consents: ["location"] });
            Countly.set_location("US", "Boston", null, null);
            afterQueue((rq) => {
                var own = ownRequests(rq).filter((req) => !req.consent);
                expect(own.length).to.equal(1);
                expect(own[0].country_code).to.equal("US");
                expect(own[0].city).to.equal("Boston");
            });
        });
    });

    it("while the server's lt is false, set_location is ignored", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { behavior_settings: { c: { lt: false } } });
            Countly.begin_session();
            Countly.set_location("US", "Boston", null, null);
            expect(logged(lines, "info", "set_location, Location tracking is turned off by the server")).to.equal(true);
            afterQueue((rq) => {
                expect(ownRequests(rq)).to.deep.equal([]);
                expect(rq.some((req) => req.country_code === "US")).to.equal(false);
            });
        });
    });
});

describe("The device metrics without a session (recordMetrics)", () => {
    it("sends the metrics a session start has, with the values of the call instead of the others in this call only", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { app_version: "1.0", metrics: { _carrier: "init", _store: "init" } });
            Countly.recordMetrics({ _app_version: "2.0", _store: "call", _locale: "fr-CA" });
            Countly.recordMetrics();
            Countly.begin_session();
            afterQueue((rq) => {
                expect(rq).to.have.length(3);
                expect(rq.map((req) => !!req.begin_session)).to.deep.equal([false, false, true]);
                var metrics = rq.map((req) => JSON.parse(req.metrics));
                expect(metrics[2]).to.include({ _app_version: "1.0", _carrier: "init", _store: "init" });
                expect(metrics[1]).to.deep.equal(metrics[2]);
                expect(metrics[0]).to.deep.equal(Object.assign({}, metrics[2], { _app_version: "2.0", _store: "call", _locale: "fr-CA" }));
                expect(rq[0]).to.include({ app_key: hp.appKey, device_id: Countly.get_device_id() });
            });
        });
    });

    it("leaves out the values of the call without a name or a value, and ignores something else than an object, with warnings", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { app_version: "1.0" });
            Countly.recordMetrics({ "": "no name", _app_version: "", _carrier: null, _store: { own: "shop" }, _density: 2 });
            Countly.recordMetrics("fr-CA");
            Countly.recordMetrics(["fr-CA"]);
            Countly.recordMetrics(null);
            Countly.begin_session();
            afterQueue((rq) => {
                var metrics = rq.map((req) => JSON.parse(req.metrics));
                expect(metrics).to.have.length(5);
                expect(metrics[0]).to.deep.equal(Object.assign({}, metrics[4], { _density: 2 }));
                expect(metrics[1]).to.deep.equal(metrics[4]);
                expect(metrics[2]).to.deep.equal(metrics[4]);
                expect(metrics[3]).to.deep.equal(metrics[4]);
                ["", "_app_version", "_carrier", "_store"].forEach((name) => {
                    expect(logged(lines, "warning", "recordMetrics, The metric:[" + name + "]"), "a warning for [" + name + "]").to.equal(true);
                });
                expect(lines.filter((line) => line.indexOf("warning [Countly] recordMetrics, The metrics must be an object") === 0)).to.have.length(2);
                expect(lines.some((line) => line.indexOf("no name") !== -1), "no value is logged").to.equal(false);
            });
        });
    });
});

describe("Request headers after init (add_custom_network_request_headers)", () => {
    function initSending(lines, options) {
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://headers.count.ly",
            log_listener: (message, level) => lines.push(level + " " + message)
        }, options || {}));
    }

    function interceptAll(seen) {
        cy.intercept("https://headers.count.ly/**", (req) => {
            seen.push({ data: String(req.url) + " " + String(req.body || ""), headers: req.headers });
            req.reply(200, { result: "Success" });
        });
    }

    function sentWith(seen, text) {
        return seen.find((req) => req.data.indexOf(text) !== -1);
    }

    it("adds the headers to the requests sent after the call, also to the ones queued before it, and a new value replaces the old one", () => {
        hp.haltAndClearStorage(() => {
            var seen = [];
            interceptAll(seen);
            cy.then(() => {
                initSending([], { headers: { "X-Init": "from-init" } });
                Countly.begin_session(true);
                Countly.add_custom_network_request_headers({ "X-Token": "first" });
            });
            cy.wait(2500).then(() => {
                var begin = sentWith(seen, "begin_session=1");
                expect(begin.headers["x-token"]).to.equal("first");
                expect(begin.headers["x-init"]).to.equal("from-init");
                Countly.add_custom_network_request_headers({ "X-Token": "second" });
                Countly.session_duration(10);
            });
            cy.wait(2500).then(() => {
                var update = sentWith(seen, "session_duration=10");
                expect(update.headers["x-token"]).to.equal("second");
                expect(update.headers["x-init"]).to.equal("from-init");
            });
        });
    });

    it("ignores a call without headers and leaves out a header whose value is not text, with warnings, and logs no header value", () => {
        hp.haltAndClearStorage(() => {
            var seen = [];
            var lines = [];
            interceptAll(seen);
            cy.then(() => {
                initSending(lines);
                Countly.add_custom_network_request_headers({});
                Countly.add_custom_network_request_headers({ "X-Token": "secret-value", "X-Number": 5, "X-Lines": "one\ntwo", "X-Wide": "令牌", "Bad Name": "value" });
                Countly.begin_session();
            });
            cy.wait(2500).then(() => {
                expect(logged(lines, "warning", "add_custom_network_request_headers, The headers must be")).to.equal(true);
                expect(logged(lines, "warning", "add_custom_network_request_headers, The value of header:[X-Number]")).to.equal(true);
                expect(logged(lines, "warning", "add_custom_network_request_headers, The value of header:[X-Lines]")).to.equal(true);
                expect(logged(lines, "warning", "add_custom_network_request_headers, The value of header:[X-Wide]")).to.equal(true);
                expect(logged(lines, "warning", "add_custom_network_request_headers, The header name:[Bad Name]")).to.equal(true);
                expect(lines.some((line) => line.indexOf("secret-value") !== -1)).to.equal(false);
                var begin = sentWith(seen, "begin_session=1");
                expect(begin, "the requests still go out").to.not.equal(undefined);
                expect(begin.headers["x-token"]).to.equal("secret-value");
                expect(begin.headers).to.not.have.property("x-number");
                expect(begin.headers).to.not.have.property("x-lines");
                expect(begin.headers).to.not.have.property("x-wide");
            });
        });
    });
});
