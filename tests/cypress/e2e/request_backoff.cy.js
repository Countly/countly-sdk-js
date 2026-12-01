/* eslint-disable require-jsdoc */
const exp = require("constants");
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

/**
1. check 30 sec timeout works(request are not removed): (2)
2. check back off works(all conditions met):
    1. D |    |    : backs off (3)
3. check back off not used(for each combination of conditions)
    2. D | FQ |    : - (4)
    3. D |    | OR : - (6)
    4. D | FQ | OR : - (5)
    5.   | FQ | OR : - (7)
    6.   | FQ |    : - (9)
    7.   |    | OR : - (8)
4. check base server works normally
    8.   |    |    : - (1)
*/

function initMain(beat, time, test_mode, backoff, sc) {
    Countly.init({
        app_key: "TEST_APP_KEY",
        url: "http://localhost:9000",
        debug: true,
        queue_size: 10,
        beat_interval: beat,
        test_mode_time: time,
        test_mode: test_mode,
        disable_backoff_mechanism: backoff,
        behavior_settings: sc
    });
}

/**
 * Condition-based wait for the persisted request queue to drain to exactly
 * `expected` entries, polling up to `maxWaitMs` before asserting.
 *
 * ROOT CAUSE of the flaky "expected 1 to equal 0" these cases hit: the queue
 * drains through a SINGLE in-flight slot (request-queue `inFlight`). In phase 1
 * the server delay is 11 s; a phase-1 request whose 11 s response straddles the
 * phase boundary keeps `inFlight` occupied, so `drainOnce` no-ops (NOT backoff,
 * NOT the fail-cooldown — instrumentation confirmed both gates stay false; the
 * sole blocker is the in-flight slot) until that ~11 s response completes. The
 * phase-2 `test_2` request therefore can sit queued for up to ~11 s before it
 * gets a drain tick. A bare `cy.wait(7000)` then a single read is SHORTER than
 * that worst case, so it intermittently observes 1.
 *
 * Polling for the real condition with a window comfortably larger than the
 * 11 s in-flight straddle removes the race WITHOUT relaxing the assertion: the
 * request DOES drain once the slot frees, and if it genuinely never drains the
 * poll exhausts and the final expect() still fails. The timeout is sized to
 * the KNOWN 11 s in-flight duration, not guessed.
 *
 * @param {number} expected - target queue length (0 for the drain cases)
 * @param {number} [maxWaitMs] - upper bound on the polling window; default
 *   18 s comfortably exceeds the 11 s worst-case in-flight straddle.
 */
function waitForQueueLength(expected, maxWaitMs) {
    maxWaitMs = (typeof maxWaitMs === "number") ? maxWaitMs : 18000;
    const step = 500;
    const poll = (remaining) => {
        cy.fetch_local_request_queue().then((rq) => {
            if (rq.length === expected || remaining <= 0) {
                cy.log("Request Queue: " + JSON.stringify(rq));
                expect(rq.length).to.equal(expected);
                return;
            }
            cy.wait(step).then(() => poll(remaining - step));
        });
    };
    poll(maxWaitMs);
}

describe("Request Back-off Mechanism Tests", () => {
    beforeEach(() => {
        cy.wait(1000);
    });
    afterEach(() => {
        cy.task("stopServer");
    });
   
    it("1_Basic test checking server works", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 0);
            cy.task("startServer");
            initMain();
            Countly.add_event({key: "test_1"});
                cy.wait(3000).then(() => {
                    cy.fetch_local_request_queue().then((rq) => {
                        cy.log("Request Queue: " + JSON.stringify(rq));
                        expect(rq.length).to.equal(0);
                        cy.task("stopServer");
                    });
                });
            });
    });
    it("2_Basic timeout test", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 31000);
            cy.task("startServer");
            initMain();
            Countly.add_event({ key: "test_1" });
            cy.wait(40000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(1);
                    cy.task("stopServer");
                });
            });
        });
    });
    it("3_Initial backoff test Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 11000);
            cy.task("startServer");
            initMain();
            Countly.add_event({ key: "test_1" });
            cy.wait(15000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    Countly.add_event({ key: "test_2" });
                    cy.task("setResponseDelay", 0);
                    Countly.get_available_feedback_widgets();
                    cy.wait(40000).then(() => {
                        cy.task("getRequests").then((reqs) => {
                            cy.log("Server Requests: " + JSON.stringify(reqs));
                            let found_test = 0;
                            let found_sc = 0;
                            let found_feedback = 0;
                            let found_hc = 0;
                            for (let i = 0; i < reqs.length; i++) {
                                if (reqs[i].body.includes("test_1")) {
                                    found_test++;
                                }
                                if (reqs[i].body.includes("hc=")) {
                                    found_hc++;
                                }
                                if (reqs[i].body.includes("feedback")) {
                                    found_feedback++;
                                }
                                if (reqs[i].body.includes("method=sc")) {
                                    found_sc++;
                                }
                            }
                            expect(found_test).to.equal(1);
                            expect(found_hc).to.equal(1);
                            expect(found_feedback).to.equal(1);
                            expect(found_sc).to.equal(1);
                        });
                        cy.fetch_local_request_queue().then((rq) => {
                            cy.log("Request Queue: " + JSON.stringify(rq));
                            expect(rq.length).to.equal(1);
                            cy.wait(21000).then(() => {
                                cy.fetch_local_request_queue().then((rq) => {
                                    cy.log("Request Queue: " + JSON.stringify(rq));
                                    expect(rq.length).to.equal(0);
                                    Countly.add_event({ key: "test_3" });
                                    cy.wait(2000).then(() => {
                                        cy.fetch_local_request_queue().then((rq) => {
                                            cy.log("Request Queue: " + JSON.stringify(rq));
                                            expect(rq.length).to.equal(0);
                                            cy.task("stopServer");
                                        });
                                    });
                                });
                            });
                        });
                    });
                });
            });
        });
    });
    it("3_B_backoff turned off Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 11000);
            cy.task("startServer");
            initMain(undefined, undefined, undefined, true);
            Countly.add_event({ key: "test_1" });
            cy.wait(15000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("setResponseDelay", 0);
                    Countly.add_event({ key: "test_2" });
                    Countly.attempt_to_send_stored_requests();
                    // Poll for the drain (window > the 11 s in-flight straddle)
                    // instead of a single read after a fixed wait — see
                    // waitForQueueLength for the root cause.
                    waitForQueueLength(0, 18000);
                    cy.then(() => { cy.task("stopServer"); });
                });
            });
        });
    });
    it("3_C_sc backoff turned off Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 11000);
            cy.task("startServer");
            initMain(undefined, undefined, undefined, undefined, {c:{ bom: false}});
            Countly.add_event({ key: "test_1" });
            cy.wait(15000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("setResponseDelay", 0);
                    Countly.add_event({ key: "test_2" });
                    Countly.attempt_to_send_stored_requests();
                    // Poll for the drain (window > the 11 s in-flight straddle)
                    // instead of a single read after a fixed wait — see
                    // waitForQueueLength for the root cause.
                    waitForQueueLength(0, 18000);
                    cy.then(() => { cy.task("stopServer"); });
                });
            });
        });
    });
    it("3_D_sc timeout and duration Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 3500);
            cy.task("startServer");
            initMain(undefined, undefined, undefined, undefined, { c: { bom_at: 3, bom_d: 15 } });
            Countly.add_event({ key: "test_1" });
            cy.wait(5000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    Countly.add_event({ key: "test_2" });
                    cy.task("setResponseDelay", 0);
                    Countly.get_available_feedback_widgets();
                    cy.wait(5000).then(() => {
                        cy.task("getRequests").then((reqs) => {
                            cy.log("Server Requests: " + JSON.stringify(reqs));
                            expect(reqs.length).to.equal(4);
                            let found_test_1 = 0;
                            let found_sc = 0;
                            let found_feedback = 0;
                            let found_hc = 0;
                            for (let i = 0; i < reqs.length; i++) {
                                if (reqs[i].body.includes("test_1")) {
                                    found_test_1++;
                                }
                                if (reqs[i].body.includes("hc=")) {
                                    found_hc++;
                                }
                                if (reqs[i].body.includes("feedback")) {
                                    found_feedback++;
                                }
                                if (reqs[i].body.includes("method=sc")) {
                                    found_sc++;
                                }
                            }
                            expect(found_test_1).to.equal(1);
                            expect(found_hc).to.equal(1);
                            expect(found_feedback).to.equal(1);
                            expect(found_sc).to.equal(1);
                        });
                        cy.fetch_local_request_queue().then((rq) => {
                            cy.log("Request Queue: " + JSON.stringify(rq));
                            expect(rq.length).to.equal(1);
                            // backoff pause (bom_d:15s) must expire and the queue
                            // drain to 0 — poll for the drain instead of a single
                            // read after a fixed wait (removes the timing race;
                            // see waitForQueueLength). The poll window covers the
                            // remainder of the 15 s pause not yet elapsed.
                            cy.wait(9000).then(() => {
                                waitForQueueLength(0, 18000);
                                cy.then(() => {
                                    Countly.add_event({ key: "test_3" });
                                });
                                waitForQueueLength(0, 18000);
                                cy.then(() => { cy.task("stopServer"); });
                            });
                        });
                    });
                });
            });
        });
    });
    it("3_E_sc timeout, duration and age Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 3500);
            cy.task("startServer");
            var oldTimestamp = Math.floor(Date.now() / 1000) - 2 * 60 * 60; // 2 hours ago
            initMain(undefined, oldTimestamp, undefined, undefined, { c: { bom_at: 3, bom_d: 15, bom_ra: 1 } });
            Countly.add_event({ key: "test_1" });
            cy.wait(5000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    Countly.add_event({ key: "test_2" });
                    cy.task("setResponseDelay", 0);
                    Countly.get_available_feedback_widgets();
                    cy.wait(5000).then(() => {
                        cy.task("getRequests").then((reqs) => {
                            cy.log("Server Requests: " + JSON.stringify(reqs));
                            expect(reqs.length).to.equal(5);
                            let found_test_1 = 0;
                            let found_test_2 = 0;
                            let found_sc = 0;
                            let found_feedback = 0;
                            let found_hc = 0;
                            for (let i = 0; i < reqs.length; i++) {
                                if (reqs[i].body.includes("test_1")) {
                                    found_test_1++;
                                }
                                if (reqs[i].body.includes("test_2")) {
                                    found_test_2++;
                                }
                                if (reqs[i].body.includes("hc=")) {
                                    found_hc++;
                                }
                                if (reqs[i].body.includes("feedback")) {
                                    found_feedback++;
                                }
                                if (reqs[i].body.includes("method=sc")) {
                                    found_sc++;
                                }
                            }
                            expect(found_test_1).to.equal(1);
                            expect(found_test_2).to.equal(1);
                            expect(found_hc).to.equal(1);
                            expect(found_feedback).to.equal(1);
                            expect(found_sc).to.equal(1);
                            cy.task("stopServer");
                        });
                    });
                });
            });
        });
    });
    it("3_F_sc request queue percentage Delay", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 3500);
            cy.task("startServer");
            initMain(undefined, undefined, undefined, undefined, { c: { bom_at: 3, bom_d: 15, bom_rqp: 0.1 } });
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            cy.wait(12000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("stopServer");
                });
            });
        });
    });
    it("4_No backoff if queue is crowded Delay_FullQueue", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 31000);
            cy.task("startServer");
            initMain();
            Countly.add_event({ key: "test_1" });
            Countly.userData.set("key", "value");
            Countly.userData.save();
            Countly.add_event({ key: "test_1" });
            Countly.userData.set("key", "value");
            Countly.userData.save();
            Countly.add_event({ key: "test_1" });
            Countly.userData.set("key", "value");
            Countly.userData.save();
            Countly.add_event({ key: "test_1" });
            Countly.userData.set("key", "value");
            Countly.userData.save();
            cy.wait(42000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(8);
                    cy.task("setResponseDelay", 11000);
                    cy.wait(90000).then(() => {
                            cy.fetch_local_request_queue().then((rq) => {
                            cy.log("Request Queue: " + JSON.stringify(rq));
                            expect(rq.length).to.equal(5);
                            cy.wait(21000).then(() => {
                                cy.fetch_local_request_queue().then((rq) => {
                                    cy.log("Request Queue: " + JSON.stringify(rq));
                                    expect(rq.length).to.equal(4);
                                    cy.wait(30000).then(() => {
                                        cy.fetch_local_request_queue().then((rq) => {
                                            cy.log("Request Queue: " + JSON.stringify(rq));
                                            expect(rq.length).to.equal(4);
                                            cy.task("stopServer");
                                        });
                                    });
                                });
                            });
                        });
                    });
                });
            });
        });
    });

    it("5_No backoff if queue is crowded Delay_FullQueue_OldRequest", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 31000);
            cy.task("startServer");
            var oldTimestamp = Math.floor(Date.now() / 1000) - 10 * 365 * 24 * 60 * 60; // 10 years old timestamp in ms
            initMain(undefined, oldTimestamp);
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            cy.wait(42000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(8);
                    cy.task("setResponseDelay", 11000);
                    cy.wait(90000).then(() => {
                        cy.fetch_local_request_queue().then((rq) => {
                            cy.log("Request Queue: " + JSON.stringify(rq));
                            expect(rq.length).to.equal(5);
                            cy.wait(66000).then(() => {
                                cy.fetch_local_request_queue().then((rq) => {
                                    cy.log("Request Queue: " + JSON.stringify(rq));
                                    expect(rq.length).to.equal(0);
                                    cy.task("stopServer");
                                });
                            });
                        });
                    });
                });
            });
        });
    });

    it("6_No backoff if queue is crowded Delay_OldRequest", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 11000);
            cy.task("startServer");
            var oldTimestamp = Math.floor(Date.now() / 1000) - 25 * 60 * 60; // 25 hours old timestamp in ms
            initMain(undefined, oldTimestamp, true);
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1"});
            Countly.attempt_to_send_stored_requests();
            Countly.test_mode_rq(false);
            cy.wait(45000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("stopServer");
                });
            });
        });
    });

    it("7_No backoff if queue is crowded FullQueue_OldRequest", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 0);
            cy.task("startServer");
            var oldTimestamp = Math.floor(Date.now() / 1000) - 25 * 60 * 60; // 25 hours old timestamp in ms
            initMain(undefined, oldTimestamp, true);
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.test_mode_rq(false);
            cy.wait(10000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("stopServer");
                });
            });
        });
    });

    it("8_No backoff OldRequest", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 0);
            cy.task("startServer");
            var oldTimestamp = Math.floor(Date.now() / 1000) - 25 * 60 * 60; // 25 hours old timestamp in ms
            initMain(undefined, oldTimestamp, true);
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.test_mode_rq(false);
            cy.wait(10000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("stopServer");
                });
            });
        });
    });

    it("9_No backoff FullQueue", () => {
        hp.haltAndClearStorage(() => {
            cy.task("setResponseDelay", 0);
            cy.task("startServer");
            initMain(undefined, undefined, true);
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.add_event({ key: "test_1" });
            Countly.attempt_to_send_stored_requests();
            Countly.test_mode_rq(false);
            cy.wait(10000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    expect(rq.length).to.equal(0);
                    cy.task("stopServer");
                });
            });
        });
    });

});


