/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/up_order.cy.js (SYNC half only).
//
//   legacy (shim)                       modern (createClient + plugins)
//   ---------------------------------   --------------------------------------------
//   Countly.init({test_mode_eq,...})    createClient({testModeEq,testMode}).use(events()).use(sessions({sessionCookie:true})).use(users())
//   Countly.begin_session()             client.sessions.begin()
//   Countly.add_event(e)                client.events.track(e)
//   Countly.user_details(obj)           client.users.set(obj)
//   Countly.userData.set('name','John') client.users.setProperty('name','John')   (NON-batch users() => immediate send per op)
//
// The users plugin folds the buffered event queue BEFORE emitting a user_details
// (the shim-hidden ordering divergence, now in core), reproducing the legacy
// rq=[...,events,user_details] interleaving. NON-batch users() is required so each
// setProperty sends ONE user_details immediately (batch mode would accumulate).
//
// OMITTED: the two "…, async" tests use Countly.q (the legacy pre-init async
// command buffer), which the modern createClient surface intentionally lacks (no
// global, no .q). Their BEHAVIOR is identical to the sync tests above (same
// orderings), so dropping them loses no unique coverage; the .q mechanism itself
// is covered by the (SDK-blocked) async_queue spec. Same convention as
// sessions.cy.js dropping its legacy-only prepareRequest describe.
import { createClient, metrics, events, sessions, users } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    // metrics() is required so begin_session carries the metrics blob
    // (check_session asserts metrics._app_version/_ua/_locale/_resolution/_density).
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testModeEq: true,
        testMode: true,
    }).use(metrics()).use(events()).use(sessions({ sessionCookie: true })).use(users());
    window.__cly = client;
}

const userDetailObj = hp.userDetailObj;

// an event object to use
const eventObj = {
    key: "in_app_purchase",
    count: 3,
    sum: 2.97,
    dur: 300,
    segmentation: {
        app_version: "1.0",
        country: "Tahiti"
    }
};
const custUP = {
    custom: { "name": "John Doe" }
};

describe("User properties order test", () => {
    it("User details order test", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.sessions.begin();
            client.events.track(eventObj);
            client.users.set(userDetailObj);
            client.events.track(eventObj);
            client.events.track(eventObj);
            client.users.set(userDetailObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
            cy.wait(500).then(() => {
                cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                    expect(rq.length).to.equal(5);
                    cy.log(rq);
                    cy.check_session(rq[0]);
                    cy.check_event(JSON.parse(rq[1].events)[0], eventObj, undefined, false);
                    cy.check_user_details(rq[2], userDetailObj);
                    cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
                    cy.check_event(JSON.parse(rq[3].events)[1], eventObj, undefined, false);
                    cy.check_user_details(rq[4], userDetailObj);
                });
            });
        });
    });
    it("User data order test", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("name", "John Doe");
            client.sessions.begin();
            client.users.setProperty("name", "John Doe");
            client.events.track(eventObj);
            client.users.setProperty("name", "John Doe");
            client.users.set(userDetailObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
            cy.wait(500).then(() => {
                cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                    expect(rq.length).to.equal(6);
                    cy.log(rq);
                    cy.check_user_details(rq[0], custUP);
                    cy.check_session(rq[1]);
                    cy.check_user_details(rq[2], custUP);
                    cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
                    cy.check_user_details(rq[4], custUP);
                    cy.check_user_details(rq[5], userDetailObj);
                });
            });
        });
    });
});
