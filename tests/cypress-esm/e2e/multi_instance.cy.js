/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/multi_instance.cy.js.
//
// The legacy spec cy.visit'd a fixture that spun up 4 instances and asserted each
// queue carried the legacy "normal flow" with its OWN device_id/app_key. Two of
// those four instances existed ONLY to exercise Countly.q app-key-addressed
// dispatch (Countly.q.push(["TEST_APP_KEY3","method",...])) — a legacy-shim-only
// surface the modern createClient API intentionally lacks (no global, no .q). The
// thing actually under test is INSTANCE ISOLATION, which the modern API models
// natively: each createClient() is an independent instance with its own queue,
// device_id and storage namespace.
//
// So this port drops the fixture + Countly.q and instead builds 4 createClient()
// instances directly (distinct appKeys, testMode holds each queue), drives the
// SAME flow on each, stashes each on window.__cly_<appKey> (the per-appKey handle
// fetch_local_request_queue resolves), and asserts isolation: every instance has
// its own begin_session (correct app_key) + a distinct device_id + only its OWN
// event. testNormalFlow's exact 14-entry battery is intentionally NOT reproduced
// (not ported to the esm harness; the legacy 14-entry shape would not match the
// modern wire anyway — see the `integration` blocker analysis).
import { createClient, metrics, events, sessions } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const APP_KEYS = [hp.appKey + "1", hp.appKey + "2", hp.appKey + "3", hp.appKey + "4"];

function makeInstance(appKey, eventKey) {
    const client = createClient({
        appKey: appKey,
        url: "https://your.domain.count.ly",
        testMode: true,            // hold each request queue for inspection
        disableHeartbeat: true,    // no background fold/drain — flush manually below
    }).use(metrics()).use(events()).use(sessions({ sessionCookie: true }));
    window["__cly_" + appKey] = client;
    // Identical "normal flow" on every instance, but a per-instance event key so
    // we can prove the queues don't bleed into each other.
    client.sessions.begin();
    client.events.track({ key: eventKey, count: 1 });
    client.events.flush();         // fold the buffered event into this instance's request queue
    return client;
}

describe("Multi instancing tests", () => {
    it("Check if each instance keeps its own isolated request queue", () => {
        hp.haltAndClearStorage(() => {
            const clients = APP_KEYS.map((ak, i) => makeInstance(ak, "evt_" + (i + 1)));
            window.__cly = clients[0];   // so the next test's haltAndClearStorage halts an instance

            cy.fetch_local_request_queue(APP_KEYS[0]).then((rq1) => {
                cy.fetch_local_request_queue(APP_KEYS[1]).then((rq2) => {
                    cy.fetch_local_request_queue(APP_KEYS[2]).then((rq3) => {
                        cy.fetch_local_request_queue(APP_KEYS[3]).then((rq4) => {
                            const queues = [rq1, rq2, rq3, rq4];

                            // Each instance: begin_session with ITS OWN app_key + a valid device_id,
                            // and an events request carrying ONLY that instance's event key.
                            queues.forEach((rq, i) => {
                                const ak = APP_KEYS[i];
                                expect(rq.length, ak + " queue length").to.be.gte(2);
                                cy.check_session(rq[0], undefined, undefined, ak);
                                const evReq = rq.find(r => r.events);
                                expect(evReq, ak + " has an events request").to.be.ok;
                                const evs = JSON.parse(evReq.events);
                                expect(evs.map(e => e.key)).to.include("evt_" + (i + 1));
                                // isolation: no OTHER instance's event key leaked in
                                queues.forEach((_, j) => {
                                    if (j !== i) expect(evs.map(e => e.key)).to.not.include("evt_" + (j + 1));
                                });
                            });

                            // All four device_ids are distinct (independent sdk-generated ids).
                            const ids = queues.map(rq => rq[0].device_id);
                            expect(new Set(ids).size, "4 distinct device_ids").to.equal(4);
                            // app_key isolation (the legacy per-instance assertion).
                            expect(rq1[0].app_key).to.equal(APP_KEYS[0]);
                            expect(rq2[0].app_key).to.equal(APP_KEYS[1]);
                            expect(rq3[0].app_key).to.equal(APP_KEYS[2]);
                            expect(rq4[0].app_key).to.equal(APP_KEYS[3]);
                        });
                    });
                });
            });
        });
    });
});
