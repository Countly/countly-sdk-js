/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");
// if you are testing on an app
const app_key = hp.appKey;
const waitTime = 7000;
const eventObj = {
    key: "buttonClick",
    count: 1,
    segmentation: {
        id: "id"
    }
};

function initMain() {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        session_update: 3,
        test_mode: true
    });
}
const dummyQueue = [
    { begin_session: 1, metrics: "{\"_app_version\":\"0.0\",\"_ua\":\"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:96.0) Gecko/20100101 Firefox/96.0\",\"_resolution\":\"1568x882\",\"_density\":1.2244897959183674,\"_locale\":\"en-US\"}", app_key: "TEST_APP_KEY", device_id: "55669b9b-f9d7-4ed5-bc77-ec5ebb65ddd8", sdk_name: "javascript_native_web", sdk_version: "21.11.0", timestamp: 1644909864950, hour: 10, dow: 2, t: 1, rr: 0 },
    { events: "[{\"key\":\"[CLY]_orientation\",\"count\":1,\"segmentation\":{\"mode\":\"portrait\"},\"timestamp\":1644909864949,\"hour\":10,\"dow\":2}]", app_key: "TEST_APP_KEY", device_id: "55669b9b-f9d7-4ed5-bc77-ec5ebb65ddd8", sdk_name: "javascript_native_web", sdk_version: "21.11.0", timestamp: 1644909864958, hour: 10, dow: 2, t: 1, rr: 0 },
    { session_duration: 4, metrics: "{\"_ua\":\"hey\"}", app_key: "TEST_APP_KEY", device_id: "55669b9b-f9d7-4ed5-bc77-ec5ebb65ddd8", sdk_name: "javascript_native_web", sdk_version: "21.11.0", timestamp: 1644909868015, hour: 10, dow: 2, t: 1, rr: 0 },
    { end_session: 1, session_duration: 10, metrics: "{\"_ua\":\"hey\"}", app_key: "TEST_APP_KEY", device_id: "55669b9b-f9d7-4ed5-bc77-ec5ebb65ddd8", sdk_name: "javascript_native_web", sdk_version: "21.11.0", timestamp: 1644909869459, hour: 10, dow: 2, t: 1, rr: 0 }
];

describe("Session tests ", () => {
    it("Checks if session start, extension and ending works with a dummy queue", () => {
        hp.haltAndClearStorage(() => {
        // initialize countly
            initMain();
            // begin session
            Countly.begin_session();
            // wait for session extension
            cy.wait(3000).then(() => {
                // end the session
                Countly.end_session(10, true);
                var queue = dummyQueue;
                // first object of the queue should be about begin session
                cy.check_session(queue[0]);
                // third object of the queue should be about session extension, also input the expected duration
                cy.check_session(queue[2], 3);
                // fourth object of the queue should be about end session, input the parameters that were used during the end session call
                cy.check_session(queue[3], 10, true);
            });
        });
    });
    it("Checks if session start, extension and ending works", () => {
        hp.haltAndClearStorage(() => {
        // initialize countly
            initMain();
            // begin session
            Countly.begin_session();
            // wait for session extension
            cy.wait(4250).then(() => {
                // end the session
                Countly.end_session(10, true);
                // get the JSON string from local storage
                cy.fetch_local_request_queue().then((rq) => {
                    // 3 sessions and 1 orientation
                    expect(rq.length).to.equal(4);
                    // first object of the queue should be about begin session, second is orientation
                    cy.check_session(rq[0]);
                    // third object of the queue should be about session extension, also input the expected duration
                    cy.check_session(rq[2], 3);
                    // fourth object of the queue should be about end session, input the parameters that were used during the end session call
                    cy.check_session(rq[3], 10, true);
                });
            });
        });
    });
    it("Records one orientation event for each resize after sessions started again on the page", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            // recorded ones: sent, or still waiting in the queues
            var orientations = () => {
                var waiting = hp.waitingQueues();
                var inRequests = sent.concat(waiting.requestQ).filter((p) => p.events).reduce((n, p) => n + JSON.parse(p.events).filter((e) => e.key === "[CLY]_orientation").length, 0);
                return inRequests + waiting.eventQ.filter((e) => e.key === "[CLY]_orientation").length;
            };
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                device_id: "first user",
                fake_request_handler: (req) => {
                    sent.push(req.params);
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.track_sessions();
            cy.wait(1000).then(() => {
                // a user switch without merge starts a session for the next user
                Countly.change_id("second user", false);
                cy.wait(1000).then(() => {
                    Countly.change_id("third user", false);
                    cy.wait(2500).then(() => {
                        expect(sent.filter((p) => p.begin_session).length, "sessions started").to.equal(3);
                        var before = orientations();
                        window.dispatchEvent(new Event("resize"));
                        cy.wait(1500).then(() => {
                            expect(orientations() - before, "orientation events for one resize").to.equal(1);
                        });
                    });
                });
            });
        });
    });
});
describe("Browser session tests, auto", () => {
    it("Single session test with auto sessions", () => {
        // the instance the tests above used would hand its queue over when the page's own instance sets the device ID, as another tab does
        if (Countly.halt !== undefined) {
            Countly.halt();
        }
        cy.visit("./tests/cypress/fixtures/session_test_auto.html?use_session_cookie=true")
            .wait(waitTime);
        cy.contains("Event").click().wait(300);
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, undefined, app_key);
        });
    });
});
describe("Browser session tests, manual 1", () => {
    it("Single sessions test with manual sessions", () => {
        cy.visit("./tests/cypress/fixtures/session_test_manual_1.html?use_session_cookie=true");
        cy.wait(waitTime + 1000);
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, undefined, app_key);
        });
    });
});
describe("Browser session tests, manual 2", () => {
    it("Single bounce test with manual sessions 2", () => {
        cy.visit("./tests/cypress/fixtures/session_test_manual_2.html?use_session_cookie=true").wait(waitTime);
        cy.contains("Event").click();
        // the page ends its session as it unloads, so it is left only once the heartbeat queued the event before that
        cy.window().should((win) => {
            expect(win.Countly._internals.getEventQueue()).to.have.length(0);
        });
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, undefined, app_key);
        });
    });
});
describe("Browser session tests, auto, no cookie", () => {
    it("Single bounce test with auto sessions and no cookies", () => {
        cy.visit("./tests/cypress/fixtures/session_test_auto.html")
            .wait(waitTime);
        cy.contains("Event").click().wait(300);
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, true, app_key);
        });
    });
});
describe("Browser session tests, manual 1, no cookie", () => {
    it("Single bounce test with manual sessions with no cookies", () => {
        cy.visit("./tests/cypress/fixtures/session_test_manual_1.html");
        cy.wait(waitTime + 1000);
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, true, app_key);
        });
    });
});
describe("Browser session tests, manual 2, no cookie", () => {
    it("Single bounce test with manual sessions 2 and no cookies", () => {
        cy.visit("./tests/cypress/fixtures/session_test_manual_2.html").wait(waitTime);
        cy.contains("Event").click();
        // the page ends its session as it unloads, so it is left only once the heartbeat queued the event before that
        cy.window().should((win) => {
            expect(win.Countly._internals.getEventQueue()).to.have.length(0);
        });
        cy.visit("./tests/cypress/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[4], 1, true, app_key);
        });
    });
});
describe("Check request related functions", () => {
    it("Check if prepareRequest forms a proper request object", () => {
        hp.haltAndClearStorage(() => {
        // initialize countly
            initMain();
            let reqObject = {};
            Countly._internals.prepareRequest(reqObject);
            cy.check_commons(reqObject);
            cy.check_request_commons(reqObject);
        });
    });
    it("Check if prepareRequest forms a proper request object from a bad one ", () => {
        hp.haltAndClearStorage(() => {
        // initialize countly
            initMain();
            let reqObject = { app_key: null, device_id: null };
            Countly._internals.prepareRequest(reqObject);
            cy.check_commons(reqObject);
            cy.check_request_commons(reqObject);
        });
    });
    it("Check if prepareRequest forms a proper request object and not erase an extra value ", () => {
        hp.haltAndClearStorage(() => {
        // initialize countly
            initMain();
            let reqObject = { extraKey: "value" };
            Countly._internals.prepareRequest(reqObject);
            expect(reqObject.extraKey).to.equal("value");
            cy.check_commons(reqObject);
            cy.check_request_commons(reqObject);
        });
    });
});
describe("Manual session calls", () => {
    function initManual(lines) {
        Countly.init({
            manual_session_control: true,
            app_key: "TEST_APP_KEY",
            url: "https://your.domain.count.ly",
            test_mode: true,
            log_listener: (message, level) => lines.push(level + " " + message)
        });
    }
    function sessionRequests() {
        return hp.waitingQueues().requestQ.filter((r) => r.begin_session || r.end_session || typeof r.session_duration !== "undefined");
    }

    it("end_session ends the session with end_session and clears the stored session, also with the session cookie", () => {
        hp.haltAndClearStorage(() => {
            initManual([]);
            Countly.begin_session();
            cy.wait(2500).then(() => {
                Countly.end_session();
                expect(localStorage.getItem("TEST_APP_KEY/cly_session"), "the stored session").to.equal(null);
                Countly.begin_session();
                cy.wait(1500).then(() => {
                    var requests = sessionRequests();
                    expect(requests.map((r) => (r.begin_session ? "begin" : r.end_session ? "end" : "update"))).to.deep.equal(["begin", "end", "begin"]);
                    expect(requests[1].session_duration).to.be.within(2, 4);
                });
            });
        });
    });

    it("end_session sends no new begin_session when the stored session has expired", () => {
        hp.haltAndClearStorage(() => {
            initManual([]);
            Countly.begin_session();
            cy.wait(1500).then(() => {
                localStorage.setItem("TEST_APP_KEY/cly_session", JSON.stringify(1));
                Countly.end_session();
                cy.wait(1000).then(() => {
                    expect(sessionRequests().filter((r) => r.begin_session), "begin_session requests").to.have.length(1);
                });
            });
        });
    });

    it("session_duration is ignored with a warning while the SDK sends the updates itself, and sent after begin_session(true)", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initManual(lines);
            Countly.begin_session();
            Countly.session_duration(30);
            expect(lines.some((line) => line.indexOf("warning [Countly] session_duration, The SDK sends the session updates itself") === 0)).to.equal(true);
            Countly.end_session();
            Countly.begin_session(true);
            Countly.session_duration(30);
            cy.wait(1500).then(() => {
                expect(sessionRequests().filter((r) => !r.begin_session && !r.end_session).map((r) => r.session_duration)).to.deep.equal([30]);
            });
        });
    });
});
