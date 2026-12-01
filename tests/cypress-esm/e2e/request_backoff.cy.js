/* eslint-disable require-jsdoc */
/* eslint-disable cypress/no-unnecessary-waiting */
//
// MODERN-ESM port of tests/cypress/e2e/request_backoff.cy.js.
//
// The legacy spec drives the global shim against a REAL localhost:9000 server
// whose per-request delay is mutated via cy.task('setResponseDelay') and asserts
// on cy.task('getRequests') (server-recorded bodies) + cy.fetch_local_request_queue().
// The ESM harness has no server; instead a scriptableTransport() REPORTS a
// response durationMs (and can fail/abort) WITHOUT sleeping. Because the
// send-backoff keys purely on the transport-reported result.durationMs
// (request-queue.js:136), arming/clearing backoff needs zero wall-clock:
//
//   legacy                                    modern
//   ---------------------------------------   ------------------------------------------
//   cy.task('setResponseDelay', 11000)        transport.setDurationMs(2000)  // > bom_at*1000, no sleep
//   cy.task('setResponseDelay', 0)            transport.setDurationMs(0)
//   cy.task('setResponseDelay', 31000)        transport.setMode('timeout')   // AbortError -> retain
//   cy.task('getRequests')                    cy.fetch_sent_requests() -> inspectRequests(transport).sent
//   cy.fetch_local_request_queue()            same (snapshotQueues().rq)
//   Countly.add_event(o)                      client.events.track(o)
//   Countly.attempt_to_send_stored_requests() client.events.flush()          // fold; heartbeat drains
//   Countly.test_mode_rq(false)               client.setTestMode(false)
//   Countly.get_available_feedback_widgets()  client.feedback.getWidgets()
//   Countly.userData.set/save                 client.users.set/save
//   test_mode_time (old ts, seconds)          testModeTime (old ts, MS) -> backdates enqueuedAt
//
// APPROVED DEVIATION (see design): the millisecond MAGNITUDES are shrunk
// (bom_at 10s->1s, bom_d 60s->6s, failTimeoutMs 60s->1.5s, the 30s timeout -> an
// instant setMode('timeout')). Every arm/no-arm DECISION, queue-length
// assertion, and request-count assertion is preserved. No assertion is loosened.
import { createClient, events, users, feedback, metrics } from 'countly-sdk-javascript/browser';
import { scriptableTransport, memoryStorage, inspectRequests } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

let client;
let transport;

// Modern analog of the legacy initMain(beat, time, test_mode, backoff, sc).
// `c` are behaviorSettings (SBS) overrides merged over the shrunk baseline.
function initMain({ testModeTime, testMode, disableBackoff, c } = {}) {
    transport = scriptableTransport({ durationMs: 0 });
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        appVersion: "0.0",
        maxQueueSize: 10,          // == legacy queue_size:10
        heartbeatMs: 100,          // snappy drains (was default 500) — keeps the suite fast
        failTimeoutMs: 1500,       // shrink the 60s post-failure cooldown
        testMode: testMode === true,
        ...(testModeTime !== undefined ? { testModeTime } : {}),
        ...(disableBackoff ? { disableBackoff: true } : {}),
        // Shrunk backoff magnitudes; bom_at 1s / bom_d 6s. rqs:10 mirrors queue_size.
        behaviorSettings: { c: { rqs: 10, bom_at: 1, bom_d: 6, ...(c || {}) } },
        storage: memoryStorage(),
        transport,
        botDetection: false,
    }).use(metrics()).use(events()).use(users()).use(feedback());
    window.__cly = client;
    window.__clyTransport = transport;
}

// --- sent[] predicates (the getRequests body-grep analogs) ---
const parseMaybe = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return v; } };
const hasEventKey = (r, key) => {
    const events = parseMaybe(r.payload && r.payload.events);
    return Array.isArray(events) && events.some((e) => e.key === key);
};
const isHc = (r) => r.payload && r.payload.hc !== undefined;
const isSc = (r) => (r.payload && r.payload.method === 'sc') || (typeof r.url === 'string' && /method=sc/.test(r.url));
const isFeedback = (r) =>
    (typeof r.functionName === 'string' && /feedback|widget/i.test(r.functionName))
    || (typeof r.url === 'string' && /feedback|widget/i.test(r.url))
    || (r.payload && (r.payload.method === 'feedback' || r.payload.widget_list !== undefined));
const countSent = (sent, pred) => sent.filter(pred).length;

/**
 * Condition-based wait for the request queue to drain to exactly `expected`,
 * polling up to `maxWaitMs`. Ported from the legacy spec (removes timing races
 * without relaxing the assertion; the final expect still fails if it never
 * reaches `expected`).
 */
function waitForQueueLength(expected, maxWaitMs) {
    maxWaitMs = (typeof maxWaitMs === "number") ? maxWaitMs : 12000;
    const step = 300;
    const poll = (remaining) => {
        cy.fetch_local_request_queue().then((rq) => {
            if (rq.length === expected || remaining <= 0) {
                expect(rq.length).to.equal(expected);
                return;
            }
            cy.wait(step).then(() => poll(remaining - step));
        });
    };
    poll(maxWaitMs);
}

describe("Request Back-off Mechanism Tests", () => {
    it("1_Basic test checking server works", () => {
        hp.haltAndClearStorage(() => {
            initMain(); // durationMs 0 -> fast success, queue drains
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                });
            });
        });
    });

    it("2_Basic timeout test", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            transport.setMode("timeout"); // AbortError -> send fails, envelope RETAINED
            client.events.track({ key: "test_1" });
            cy.wait(3000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                });
            });
        });
    });

    it("3_Initial backoff test Delay", () => {
        hp.haltAndClearStorage(() => {
            initMain(); // defaults (shrunk): bom_at 1s, bom_d 6s
            transport.setDurationMs(2000); // > bom_at*1000 -> "slow" success arms backoff
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    // test_1 sent (slow) and drained; backoff now ARMED
                    expect(rq.length).to.equal(0);
                    client.events.track({ key: "test_2" });
                    transport.setDurationMs(0);
                    client.feedback.getWidgets().catch(() => {});
                    cy.wait(2000).then(() => {
                        cy.fetch_sent_requests().then((sent) => {
                            expect(countSent(sent, (r) => hasEventKey(r, "test_1"))).to.equal(1);
                            expect(countSent(sent, isHc)).to.equal(1);
                            expect(countSent(sent, isFeedback)).to.equal(1);
                            expect(countSent(sent, isSc)).to.equal(1);
                        });
                        cy.fetch_local_request_queue().then((rq) => {
                            // test_2 held by the backoff pause
                            expect(rq.length).to.equal(1);
                            // pause (bom_d 6s) expires -> test_2 drains
                            waitForQueueLength(0, 12000);
                            cy.then(() => { client.events.track({ key: "test_3" }); });
                            waitForQueueLength(0, 12000);
                        });
                    });
                });
            });
        });
    });

    it("3_B_backoff turned off Delay", () => {
        hp.haltAndClearStorage(() => {
            initMain({ disableBackoff: true }); // == legacy disable_backoff_mechanism:true
            transport.setDurationMs(2000);      // slow, but backoff is OFF -> no pause arms
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                    transport.setDurationMs(0);
                    client.events.track({ key: "test_2" });
                    client.events.flush();
                    waitForQueueLength(0, 12000); // test_2 drains (no backoff hold)
                });
            });
        });
    });

    it("3_C_sc backoff turned off Delay", () => {
        hp.haltAndClearStorage(() => {
            initMain({ c: { bom: false } }); // SBS master switch OFF
            transport.setDurationMs(2000);
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                    transport.setDurationMs(0);
                    client.events.track({ key: "test_2" });
                    client.events.flush();
                    waitForQueueLength(0, 12000);
                });
            });
        });
    });

    it("3_D_sc timeout and duration Delay", () => {
        hp.haltAndClearStorage(() => {
            initMain({ c: { bom_at: 2, bom_d: 6 } }); // custom SBS accepted-timeout + pause
            transport.setDurationMs(3000);            // > bom_at*1000 (2000) -> arms
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                    client.events.track({ key: "test_2" });
                    transport.setDurationMs(0);
                    client.feedback.getWidgets().catch(() => {});
                    cy.wait(2000).then(() => {
                        cy.fetch_sent_requests().then((sent) => {
                            expect(sent.length).to.equal(4);
                            expect(countSent(sent, (r) => hasEventKey(r, "test_1"))).to.equal(1);
                            expect(countSent(sent, isHc)).to.equal(1);
                            expect(countSent(sent, isFeedback)).to.equal(1);
                            expect(countSent(sent, isSc)).to.equal(1);
                        });
                        cy.fetch_local_request_queue().then((rq) => {
                            expect(rq.length).to.equal(1); // test_2 held by pause
                            waitForQueueLength(0, 12000);   // bom_d 3s expires -> drains
                            cy.then(() => { client.events.track({ key: "test_3" }); });
                            waitForQueueLength(0, 12000);
                        });
                    });
                });
            });
        });
    });

    it("3_E_sc timeout, duration and age Delay", () => {
        hp.haltAndClearStorage(() => {
            const oldTimestamp = Date.now() - 2 * 60 * 60 * 1000; // 2 hours ago (ms)
            initMain({ testModeTime: oldTimestamp, c: { bom_at: 2, bom_d: 3, bom_ra: 1 } });
            transport.setDurationMs(3000); // slow, but the request is 2h old > bom_ra 1h -> NO arm
            client.events.track({ key: "test_1" });
            cy.wait(2000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                    client.events.track({ key: "test_2" });
                    transport.setDurationMs(0);
                    client.feedback.getWidgets().catch(() => {});
                    cy.wait(2000).then(() => {
                        cy.fetch_sent_requests().then((sent) => {
                            expect(sent.length).to.equal(5); // both test_1 AND test_2 reach transport
                            expect(countSent(sent, (r) => hasEventKey(r, "test_1"))).to.equal(1);
                            expect(countSent(sent, (r) => hasEventKey(r, "test_2"))).to.equal(1);
                            expect(countSent(sent, isHc)).to.equal(1);
                            expect(countSent(sent, isFeedback)).to.equal(1);
                            expect(countSent(sent, isSc)).to.equal(1);
                        });
                    });
                });
            });
        });
    });

    it("3_F_sc request queue percentage Delay", () => {
        hp.haltAndClearStorage(() => {
            initMain({ c: { bom_at: 2, bom_d: 3, bom_rqp: 0.1 } }); // threshold = cap(10)*0.1 = 1
            transport.setDurationMs(3000); // slow, but the queue is "crowded" vs the tiny threshold -> NO arm
            client.events.track({ key: "test_1" });
            client.events.flush();
            client.events.track({ key: "test_1" });
            client.events.flush();
            client.events.track({ key: "test_1" });
            cy.wait(6000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                });
            });
        });
    });

    it("6_No backoff if queue is crowded Delay_OldRequest", () => {
        hp.haltAndClearStorage(() => {
            const oldTimestamp = Date.now() - 25 * 60 * 60 * 1000; // 25 hours ago (ms) > bom_ra 24h
            initMain({ testModeTime: oldTimestamp, testMode: true });
            transport.setDurationMs(2000); // slow, but old -> exempt from backoff
            for (let i = 0; i < 4; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.then(() => { client.setTestMode(false); }); // release the hold
            waitForQueueLength(0, 12000);
        });
    });

    it("7_No backoff if queue is crowded FullQueue_OldRequest", () => {
        hp.haltAndClearStorage(() => {
            const oldTimestamp = Date.now() - 25 * 60 * 60 * 1000;
            initMain({ testModeTime: oldTimestamp, testMode: true });
            transport.setDurationMs(0); // no delay
            for (let i = 0; i < 8; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.then(() => { client.setTestMode(false); });
            waitForQueueLength(0, 12000);
        });
    });

    it("8_No backoff OldRequest", () => {
        hp.haltAndClearStorage(() => {
            const oldTimestamp = Date.now() - 25 * 60 * 60 * 1000;
            initMain({ testModeTime: oldTimestamp, testMode: true });
            transport.setDurationMs(0);
            for (let i = 0; i < 4; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.then(() => { client.setTestMode(false); });
            waitForQueueLength(0, 12000);
        });
    });

    it("9_No backoff FullQueue", () => {
        hp.haltAndClearStorage(() => {
            initMain({ testMode: true }); // no old timestamp
            transport.setDurationMs(0);
            for (let i = 0; i < 8; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.then(() => { client.setTestMode(false); });
            waitForQueueLength(0, 12000);
        });
    });

    it("4_No backoff if queue is crowded Delay_FullQueue", () => {
        // NOTE (approved instant-transport deviation): the legacy real-time trajectory
        // 8 -> 5 -> 4 -> 4 is a sampling artifact of 11s-per-send REAL draining. With an
        // instant transport the crowded queue drains 8 -> 4 at once and backoff engages
        // at the 50% threshold (cap 10 * bom_rqp 0.5 = 5), FREEZING it at 4. We assert the
        // retained-8 and the frozen-4 (sampled twice within one bom_d window). The
        // intermediate "5" sample cannot exist without real per-send latency; the LOGIC
        // (crowded queue keeps draining, then freezes at the threshold) is preserved.
        hp.haltAndClearStorage(() => {
            initMain(); // baseline: bom_at 1, bom_d 6, bom_rqp 0.5 -> threshold 5
            transport.setMode("timeout"); // phase 1: all sends time out -> retained
            for (let i = 0; i < 8; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.wait(3000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(8); // all retained under timeout
                    transport.setMode("ok");
                    transport.setDurationMs(2000); // slow success -> backoff arms once queue thins below 5
                    waitForQueueLength(4, 12000);   // drains 8 -> 4 then freezes
                    cy.wait(2500).then(() => {
                        cy.fetch_local_request_queue().then((rq2) => {
                            expect(rq2.length).to.equal(4); // still frozen at the threshold (within bom_d)
                        });
                    });
                });
            });
        });
    });

    it("5_No backoff if queue is crowded Delay_FullQueue_OldRequest", () => {
        // NOTE (approved instant-transport deviation): legacy trajectory 8 -> 5 -> 0. Old
        // requests (10y > bom_ra 24h) are exempt from backoff, so once responses succeed
        // the whole crowded queue drains to 0 (unlike test 4 which freezes). The
        // intermediate "5" sample is a real-time artifact; we assert retained-8 then drained-0.
        hp.haltAndClearStorage(() => {
            const oldTimestamp = Date.now() - 10 * 365 * 24 * 60 * 60 * 1000; // 10 years ago (ms)
            initMain({ testModeTime: oldTimestamp });
            transport.setMode("timeout");
            for (let i = 0; i < 8; i++) {
                client.events.track({ key: "test_1" });
                client.events.flush();
            }
            cy.wait(3000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(8);
                    transport.setMode("ok");
                    transport.setDurationMs(2000); // slow, but old -> backoff exempt -> drains fully
                    waitForQueueLength(0, 15000);
                });
            });
        });
    });
});
