/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

Countly.q = Countly.q || [];

function initMain() {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode_eq: true,
        test_mode: true
    });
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
    custom: { "name": "John Doe"}
}

describe("User properties order test", () => {
    it("User details order test", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.begin_session();
            Countly.add_event(eventObj);
            Countly.user_details(userDetailObj);
            Countly.add_event(eventObj);
            Countly.add_event(eventObj);
            Countly.user_details(userDetailObj);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
            cy.wait(500).then(() => {
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                expect(rq.length).to.equal(5);
                cy.log(rq);
                cy.check_session(rq[0]);
                cy.check_event(JSON.parse(rq[1].events)[1], eventObj, undefined, false);
                cy.check_user_details(rq[2], userDetailObj);
                cy.check_event(JSON.parse(rq[3].events)[0], eventObj, undefined, false);
                cy.check_event(JSON.parse(rq[3].events)[1], eventObj, undefined, false);
                cy.check_user_details(rq[4], userDetailObj);
            });
        });
        });
    });
    it("User details order test, async", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.q.push(['track_sessions']);
            Countly.q.push(['add_event', eventObj]);
            Countly.q.push(['user_details', userDetailObj]);
            Countly.q.push(['add_event', eventObj]);
            Countly.q.push(['add_event', eventObj]);
            Countly.q.push(['user_details', userDetailObj]);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
            });
            cy.wait(500).then(() => {
                cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                    expect(rq.length).to.equal(5);
                    cy.log(rq);
                    cy.check_session(rq[0]);
                    cy.check_event(JSON.parse(rq[1].events)[1], eventObj, undefined, false);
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
            Countly.userData.set("name", "John Doe");
            Countly.begin_session();
            Countly.userData.set("name", "John Doe");
            Countly.add_event(eventObj);
            Countly.userData.set("name", "John Doe");
            Countly.user_details(userDetailObj);
            cy.wait(1000).then(() => {
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(0);
                });
                cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                    expect(rq.length).to.equal(6);
                    cy.log(rq);
                    cy.check_user_details(rq[0], custUP);
                    cy.check_session(rq[1]);
                    // each save first sends the events recorded before it: the orientation event of the session start
                    expect(JSON.parse(rq[2].events)[0].key).to.equal("[CLY]_orientation");
                    cy.check_user_details(rq[3], custUP);
                    cy.check_event(JSON.parse(rq[4].events)[0], eventObj, undefined, false);
                    // the pending custom change and the user details go out together, after the events before them
                    cy.check_user_details(rq[5], userDetailObj);
                    expect(JSON.parse(rq[5].user_details).custom.name).to.equal("John Doe");
                });
            });
        });
    });
    it("User data order test, async", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.q.push(['userData.set', "name", "John Doe"]);
            Countly.q.push(['track_sessions']);
            Countly.q.push(['userData.set', "name", "John Doe"]);
            Countly.q.push(['add_event', eventObj]);
            Countly.q.push(['userData.set', "name", "John Doe"]);
            Countly.q.push(['user_details', userDetailObj]);
            cy.wait(1000).then(() => {
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(0);
                });
                cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                    expect(rq.length).to.equal(6);
                    cy.log(rq);
                    cy.check_user_details(rq[0], custUP);
                    cy.check_session(rq[1]);
                    // each save first sends the events recorded before it: the orientation event of the session start
                    expect(JSON.parse(rq[2].events)[0].key).to.equal("[CLY]_orientation");
                    cy.check_user_details(rq[3], custUP);
                    cy.check_event(JSON.parse(rq[4].events)[0], eventObj, undefined, false);
                    // the pending custom change and the user details go out together, after the events before them
                    cy.check_user_details(rq[5], userDetailObj);
                    expect(JSON.parse(rq[5].user_details).custom.name).to.equal("John Doe");
                });
            });
        });
    });
});
