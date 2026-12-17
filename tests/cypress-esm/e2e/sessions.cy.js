/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/sessions.cy.js. Drives createClient()
// directly (no legacy shim). One-to-one SDK mapping; test logic/assertions
// unchanged:
//
//   legacy (shim)                     modern (createClient + sessions plugin)
//   -------------------------------   ----------------------------------------------
//   Countly.init({ session_update:3 })  createClient({ behaviorSettings:{ c:{ sui:3 } } })
//   (default use_session_cookie:true)   .use(sessions({ sessionCookie: true }))  + full chain
//   Countly.begin_session()             client.sessions.begin({ autoExtend: true }), with manualSessionControl: true
//   Countly.end_session(10, true)       client.sessions.end(10)   // force=true -> a REAL end
//   cy.visit(fixtures/*.html)           cy.visit(cypress-esm/fixtures/*.html) (ported fixtures)
//   cy.fetch_local_request_queue()      AUT/persisted/spec-frame read (see commands.js)
//
// initMain composes the SAME plugin set the legacy entry auto-composed
// (src/legacy/index.js:275-301) so the begin_session metrics + the [CLY]_orientation
// event the assertions expect are present.
//
// OMITTED — the legacy "Check request related functions" describe (3 tests) drives
// `Countly._internals.prepareRequest(obj)`, a shim-only request-shaping internal
// with NO modern equivalent (SDK_GAP, confirmed by the fixture-port audit). It is
// intentionally not ported.
import {
    createClient, metrics, sessions, events, orientation, views, users, utm,
    crashes, remoteConfig, apm, abTesting, feedback, starRating, attribution,
    location, spaViews, links, forms, content,
} from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const app_key = hp.appKey;
const waitTime = 7000;
const eventObj = {
    key: "buttonClick",
    count: 1,
    segmentation: {
        id: "id"
    }
};

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        behaviorSettings: { c: { sui: 3 } }, // == legacy session_update:3 (SBS sui)
        testMode: true,
        manualSessionControl: true, // == legacy manual_session_control: true, the sessions are the test's calls
    }).use(metrics()).use(sessions({ sessionCookie: true })).use(events())
        .use(orientation()).use(views({ sessionCookie: true })).use(users())
        .use(utm({ tags: undefined })).use(crashes()).use(remoteConfig()).use(apm()).use(abTesting())
        .use(feedback()).use(starRating()).use(attribution()).use(location())
        .use(spaViews()).use(links({ autoAttach: false })).use(forms({ autoAttach: false })).use(content());
    window.__cly = client;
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
            client.sessions.begin({ autoExtend: true }); // == legacy begin_session(), which extends the session itself
            // wait for session extension
            cy.wait(3000).then(() => {
                // end the session
                client.sessions.end(10);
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
            client.sessions.begin({ autoExtend: true }); // == legacy begin_session(), which extends the session itself
            // wait for session extension
            cy.wait(4250).then(() => {
                // end the session
                client.sessions.end(10);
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
});
describe("Browser session tests, auto", () => {
    it("Single session test with auto sessions", () => {
        cy.visit("./tests/cypress-esm/fixtures/session_test_auto.html?use_session_cookie=true")
            .wait(waitTime);
        cy.contains("Event").click().wait(300);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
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
        cy.visit("./tests/cypress-esm/fixtures/session_test_manual_1.html?use_session_cookie=true");
        cy.wait(waitTime + 1000);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[3], 1, undefined, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[4].events)[0], eventObj, undefined, false);
        });
    });
});
describe("Browser session tests, manual 2", () => {
    it("Single bounce test with manual sessions 2", () => {
        cy.visit("./tests/cypress-esm/fixtures/session_test_manual_2.html?use_session_cookie=true").wait(waitTime);
        cy.contains("Event").click().wait(300);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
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
        cy.visit("./tests/cypress-esm/fixtures/session_test_auto.html")
            .wait(waitTime);
        cy.contains("Event").click().wait(300);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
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
        cy.visit("./tests/cypress-esm/fixtures/session_test_manual_1.html");
        cy.wait(waitTime + 1000);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
        cy.fetch_local_request_queue(app_key).then((rq) => {
            cy.log(rq);
            // 3 session and 1 orientation 1 event
            expect(rq.length).to.equal(5);
            // first object of the queue should be about begin session, second is orientation
            cy.check_session(rq[0], undefined, undefined, app_key);
            // third object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[2], 5, undefined, app_key);
            // fifth object of the queue should be about session extension, also input the expected duration
            cy.check_session(rq[3], 1, true, app_key);
            // fourth object of the queue should be about event sent
            cy.check_event(JSON.parse(rq[4].events)[0], eventObj, undefined, false);
        });
    });
});
describe("Browser session tests, manual 2, no cookie", () => {
    it("Single bounce test with manual sessions 2 and no cookies", () => {
        cy.visit("./tests/cypress-esm/fixtures/session_test_manual_2.html").wait(waitTime);
        cy.contains("Event").click().wait(500);
        cy.visit("./tests/cypress-esm/fixtures/base.html");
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
