/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initAnsweredBy(body) {
    cy.intercept("https://test.count.ly/o/**", { statusCode: 200, body: {} });
    cy.intercept("POST", "https://test.count.ly/i*", { statusCode: 200, body: body }).as("ingest");
    cy.then(() => {
        Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly" });
        Countly.begin_session();
    });
}

function sessionBeginsWaiting() {
    return hp.waitingQueues().requestQ.filter((req) => req.begin_session === 1).length;
}

function userDetailSteps(requests) {
    return requests.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details).custom.step);
}

describe("Request rules", () => {
    it("counts a 2xx answer whose JSON object has a result key as delivered, whatever its value", () => {
        hp.haltAndClearStorage(() => {
            initAnsweredBy({ result: "" });
            cy.wait("@ingest");
            cy.window({ timeout: 5000 }).should(() => {
                expect(sessionBeginsWaiting(), "begin_session no longer waiting").to.equal(0);
            });
        });
    });

    it("keeps a request whose answer has no result key, to send it again", () => {
        hp.haltAndClearStorage(() => {
            initAnsweredBy({ status: "ok" });
            cy.wait("@ingest");
            cy.wait(500).then(() => {
                expect(sessionBeginsWaiting(), "begin_session still waiting").to.equal(1);
            });
        });
    });

    it("holds exactly the request queue size, dropping the oldest requests", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", test_mode: true, queue_size: 3 });
            for (var step = 1; step <= 5; step++) {
                Countly.user_details({ custom: { step: step } });
                Countly.userData.save();
            }
            cy.wait(1000).then(() => {
                var waiting = hp.waitingQueues().requestQ;
                expect(waiting.length, "within the request queue size").to.equal(3);
                var steps = userDetailSteps(waiting);
                expect(steps, "the newest kept").to.include(5);
                expect(steps, "the oldest dropped").to.not.include(1);
                expect(steps, "the second oldest dropped").to.not.include(2);
            });
        });
    });
});

describe("Event queue cap, request timeout and backoff start", () => {
    /**
     * Leaves requests in the browser's storage, as a page that could not send them did
     * @param {Array} hoursAgo - for each request, how many hours ago it was recorded
     */
    function leaveRequests(hoursAgo) {
        var queue = hoursAgo.map((hours, i) => {
            var ts = Date.now() - hours * 60 * 60 * 1000;
            return { app_key: hp.appKey, device_id: "visitor", t: 0, timestamp: ts, events: JSON.stringify([{ key: "left_" + i, count: 1, timestamp: ts }]) };
        });
        localStorage.setItem(hp.appKey + "/cly_queue", JSON.stringify(queue));
    }

    /**
     * Starts the SDK against a server that answers the requests after delayMs, collecting the log lines
     * @param {Number} delayMs - how long the server takes to answer a request
     * @param {Array} lines - collects "level message" lines
     * @param {Object} options - init options
     */
    function initAgainstSlowServer(delayMs, lines, options) {
        cy.intercept("https://test.count.ly/o/**", { statusCode: 200, body: {} });
        cy.intercept("POST", "https://test.count.ly/i*", (req) => {
            req.reply({ delay: delayMs, statusCode: 200, body: { result: "Success" } });
        });
        cy.then(() => {
            Countly.init(Object.assign({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                device_id: "visitor",
                disable_health_check: true,
                log_listener: (message, level) => lines.push(level + " " + message)
            }, options));
        });
    }

    function backoffStarted(lines) {
        return lines.some((line) => line.indexOf("warning [Countly] Request back-off started") === 0);
    }

    it("moves the events into a request once the event queue holds 1,000, also with a higher max_events", () => {
        hp.haltAndClearStorage(() => {
            Countly.noHeartBeat = true;
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", test_mode: true, max_events: 5000 });
            for (var i = 0; i < 1000; i++) {
                Countly.add_event({ key: "event_" + i });
            }
            cy.wait(1500).then(() => {
                var queues = hp.waitingQueues();
                var batches = queues.requestQ.filter((req) => req.events).map((req) => JSON.parse(req.events).length);
                expect(batches, "one request with all 1,000 events").to.deep.equal([1000]);
                expect(queues.eventQ, "no event dropped or left behind").to.have.length(0);
            });
        });
    });

    it("gives up a request that takes longer than request_timeout_duration, so it waits to be sent again", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            leaveRequests([0]);
            initAgainstSlowServer(2500, lines, { request_timeout_duration: 1 });
            cy.wait(4000).then(() => {
                expect(hp.waitingQueues().requestQ.filter((req) => req.events), "the request timed out and waits").to.have.length(1);
            });
        });
    });

    it("ignores a request_timeout_duration below 1 with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", test_mode: true, request_timeout_duration: 0, log_listener: (message, level) => lines.push(level + " " + message) });
            expect(lines.some((line) => line.indexOf("warning [Countly] initialize, request_timeout_duration") === 0)).to.equal(true);
        });
    });

    it("starts a backoff when the queue left is exactly the accepted share", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            // only the first request is young enough for a backoff, so only its answer can start one: 2 left of a share of 2
            leaveRequests([0, 30, 30]);
            initAgainstSlowServer(2100, lines, { queue_size: 4, behavior_settings: { c: { bom_at: 1, bom_rqp: 0.5 } } });
            cy.wait(8000).then(() => {
                expect(backoffStarted(lines), "2 requests left of a share of 2").to.equal(true);
            });
        });
    });

    it("starts a backoff when the answer takes bom_at seconds, measured in milliseconds", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            leaveRequests([0]);
            initAgainstSlowServer(1050, lines, { behavior_settings: { c: { bom_at: 1 } } });
            cy.window({ timeout: 5000 }).should(() => {
                expect(backoffStarted(lines), "an answer of about 1.05 s with bom_at 1").to.equal(true);
            });
        });
    });
});
