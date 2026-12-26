/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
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
    }, options));
}

function warned(lines, text) {
    return lines.some((line) => line.indexOf("warning [Countly] " + text) === 0);
}

/**
 * The waiting requests, once the client hints let them into the queue (within a second)
 * @param {Function} check - called with the waiting requests
 */
function afterQueue(check) {
    cy.wait(1500).then(() => check(hp.waitingQueues().requestQ));
}

describe("Maximum request age (request_drop_age_hours)", () => {
    function leaveRequestFrom(hoursAgo, key) {
        var ts = Date.now() - hoursAgo * 60 * 60 * 1000;
        localStorage.setItem(hp.appKey + "/cly_queue", JSON.stringify([{ app_key: hp.appKey, device_id: "visitor", t: 0, timestamp: ts, events: JSON.stringify([{ key: key, count: 1, timestamp: ts }]) }]));
    }

    function initSending(sent, lines, options) {
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://example.count.ly",
            device_id: "visitor",
            log_listener: (message, level) => lines.push(level + " " + message),
            fake_request_handler: (req) => {
                sent.push(req.params);
                return { status: 200, responseText: "{\"result\":\"Success\"}" };
            }
        }, options));
    }

    function sentEventKeys(sent) {
        return sent.filter((p) => p.events).reduce((all, p) => all.concat(JSON.parse(p.events).map((e) => e.key)), []);
    }

    it("drops queued requests older than request_drop_age_hours instead of sending them", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            leaveRequestFrom(2, "two_hours_old");
            initSending(sent, [], { request_drop_age_hours: 1 });
            Countly.add_event({ key: "fresh" });
            cy.wait(1500).then(() => {
                expect(sentEventKeys(sent)).to.deep.equal(["fresh"]);
            });
        });
    });

    it("lets the server's dort decide over request_drop_age_hours", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            leaveRequestFrom(2, "two_hours_old");
            initSending(sent, [], { request_drop_age_hours: 1, behavior_settings: { c: { dort: 3 } } });
            Countly.add_event({ key: "fresh" });
            cy.wait(1500).then(() => {
                expect(sentEventKeys(sent)).to.deep.equal(["two_hours_old", "fresh"]);
            });
        });
    });

    it("ignores an invalid request_drop_age_hours with a warning and keeps every request", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            var lines = [];
            leaveRequestFrom(2, "two_hours_old");
            initSending(sent, lines, { request_drop_age_hours: -1 });
            Countly.add_event({ key: "fresh" });
            expect(warned(lines, "initialize, request_drop_age_hours")).to.equal(true);
            cy.wait(1500).then(() => {
                expect(sentEventKeys(sent)).to.deep.equal(["two_hours_old", "fresh"]);
            });
        });
    });

    it("ignores a queue_size, max_events, session_update or fail_timeout below 1 with a warning and uses the default", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { test_mode_eq: false, queue_size: 0, max_events: 0, session_update: 0, fail_timeout: 0 });
            Countly.add_event({ key: "first" });
            Countly.add_event({ key: "second" });
            cy.wait(1500).then(() => {
                var eventRequests = hp.waitingQueues().requestQ.filter((request) => request.events);
                expect(eventRequests.map((request) => JSON.parse(request.events).map((event) => event.key))).to.deep.equal([["first", "second"]]);
                ["queue_size", "max_events", "session_update", "fail_timeout"].forEach((option) => {
                    expect(warned(lines, "initialize, " + option + " must be a whole number of at least 1"), option).to.equal(true);
                });
            });
        });
    });
});

describe("Location options (location, disable_location)", () => {
    it("sends the GPS coordinates of the location option with the other location values", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", city: "Berlin", location: "52.52001,13.40495" });
            Countly.begin_session();
            afterQueue((rq) => {
                var begin = rq.find((req) => req.begin_session === 1);
                expect(begin.location).to.equal("52.52001,13.40495");
                expect(begin.country_code).to.equal("DE");
                expect(begin.city).to.equal("Berlin");
            });
        });
    });

    it("ignores coordinates that are not latitude,longitude with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { location: "north" });
            Countly.begin_session();
            expect(warned(lines, "initialize, location")).to.equal(true);
            afterQueue((rq) => {
                var begin = rq.find((req) => req.begin_session === 1);
                expect(begin).to.not.have.property("location");
            });
        });
    });

    it("warns about a city without its country, and still sends it", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { city: "Berlin" });
            Countly.begin_session();
            expect(warned(lines, "initialize, city and country_code")).to.equal(true);
            afterQueue((rq) => {
                expect(rq.find((req) => req.begin_session === 1).city).to.equal("Berlin");
                lines.length = 0;
                Countly.halt();
                initLogging(lines, { city: "Berlin", country_code: "DE" });
                expect(warned(lines, "initialize, city and country_code")).to.equal(false);
            });
        });
    });

    it("disable_location sends the empty location and none of the location values", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", city: "Berlin", location: "52.52001,13.40495", disable_location: true });
            Countly.begin_session();
            afterQueue((rq) => {
                var begin = rq.find((req) => req.begin_session === 1);
                expect(begin.location).to.equal("");
                expect(begin).to.not.have.property("country_code");
                expect(begin).to.not.have.property("city");
            });
        });
    });

    it("the server's lt true turns location on over disable_location", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { country_code: "DE", disable_location: true, behavior_settings: { c: { lt: true } } });
            Countly.begin_session();
            afterQueue((rq) => {
                var begin = rq.find((req) => req.begin_session === 1);
                expect(begin.country_code).to.equal("DE");
                expect(begin).to.not.have.property("location");
            });
        });
    });
});

describe("User properties at init (user_properties)", () => {
    it("sends the user properties right after init, the standard fields at the top and the rest as custom", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { user_properties: { name: "Jane", plan: "pro" } });
            afterQueue((rq) => {
                var details = rq.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details));
                expect(details).to.deep.equal([{ name: "Jane", custom: { plan: "pro" } }]);
            });
        });
    });

    it("ignores an empty user_properties with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { user_properties: {} });
            expect(warned(lines, "initialize, user_properties")).to.equal(true);
            afterQueue((rq) => {
                expect(rq.filter((req) => req.user_details)).to.have.length(0);
            });
        });
    });
});

describe("Profile picture size limit (max_value_size_picture)", () => {
    it("cuts the picture value to max_value_size_picture", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { max_value_size_picture: 10 });
            Countly.user_details({ picture: "https://example.com/a.png" });
            afterQueue((rq) => {
                var details = rq.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details));
                expect(details[0].picture).to.equal("https://ex");
            });
        });
    });

    it("ignores a max_value_size_picture below 1 with a warning and keeps 4096", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { max_value_size_picture: 0 });
            Countly.user_details({ picture: "https://example.com/a.png" });
            expect(warned(lines, "initialize, max_value_size_picture")).to.equal(true);
            afterQueue((rq) => {
                var details = rq.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details));
                expect(details[0].picture).to.equal("https://example.com/a.png");
            });
        });
    });
});
