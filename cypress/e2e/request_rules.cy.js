/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

function initAnsweredBy(body) {
    cy.intercept("https://test.count.ly/o/**", { statusCode: 200, body: {} });
    cy.intercept("POST", "https://test.count.ly/i*", { statusCode: 200, body: body }).as("ingest");
    cy.then(() => {
        Countly.init({ app_key: hp.appKey, url: "https://test.count.ly" });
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
            Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", test_mode: true, queue_size: 3 });
            for (var step = 1; step <= 5; step++) {
                Countly.user_details({ custom: { step: step } });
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
