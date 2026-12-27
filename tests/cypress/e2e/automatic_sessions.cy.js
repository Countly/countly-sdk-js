/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

/**
 * Starts the SDK with the requests and the events kept in their queues, and collects the log lines
 * @param {Array} lines - collects "level message" lines
 * @param {Object} options - more init options
 */
function initLogging(lines, options) {
    Countly.init(Object.assign({
        app_key: hp.appKey,
        url: "https://example.count.ly",
        test_mode: true,
        test_mode_eq: true,
        log_listener: (message, level) => lines.push(level + " " + message)
    }, options));
}

function waitingWith(param) {
    return hp.waitingQueues().requestQ.filter((req) => typeof req[param] !== "undefined").length;
}

describe("Automatic sessions", () => {
    it("wait for track_sessions, so a site that never calls it sends no session", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], {});
            Countly.add_event({ key: "without_session" });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "before the call").to.equal(0);
                Countly.track_sessions();
            });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "after the call").to.equal(1);
            });
        });
    });

    it("start at init with manual_session_control set to false", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { manual_session_control: false });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session")).to.equal(1);
            });
        });
    });

    it("ignore begin_session, session_duration and end_session with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, {});
            Countly.track_sessions();
            Countly.begin_session();
            Countly.session_duration(10);
            Countly.end_session(10);
            ["begin_session", "session_duration", "end_session"].forEach((call) => {
                expect(lines.some((line) => line.indexOf("warning [Countly] " + call + ", Automatic session tracking is on") === 0), call).to.equal(true);
            });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "only the automatic session").to.equal(1);
                expect(waitingWith("end_session"), "the session still runs").to.equal(0);
            });
        });
    });

    it("leave the sessions to the app's calls until track_sessions is called", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], {});
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "no session at init").to.equal(0);
                Countly.begin_session(true);
                Countly.session_duration(30);
                Countly.end_session(10, true);
            });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session")).to.equal(1);
                var durations = hp.waitingQueues().requestQ.filter((req) => typeof req.session_duration !== "undefined");
                expect(durations.map((req) => [Number(req.session_duration), typeof req.end_session !== "undefined"])).to.deep.equal([[30, false], [10, true]]);
            });
        });
    });

    it("follow the server's ast over the init option", () => {
        hp.haltAndClearStorage(() => {
            initLogging([], { manual_session_control: false, behavior_settings: { c: { ast: false } } });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session")).to.equal(0);
            });
        });
    });
});
