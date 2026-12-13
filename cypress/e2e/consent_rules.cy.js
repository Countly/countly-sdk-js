/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

/**
 * Starts the SDK with the requests and the events kept in their queues
 * @param {Object} options - more init options
 */
function initKeeping(options) {
    Countly.init(Object.assign({ manual_session_control: true, app_key: hp.appKey, url: "https://example.count.ly", test_mode: true, test_mode_eq: true }, options));
}

function waiting(check) {
    cy.wait(2500).then(() => check(hp.waitingQueues()));
}

describe("Consent rules", () => {
    it("ignores start_event without the events consent, so the timed event does not run", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.start_event("timed");
            Countly.add_consent("events");
            Countly.end_event("timed");
            waiting((queues) => {
                expect(queues.eventQ.map((e) => e.key)).to.not.include("timed");
            });
        });
    });

    it("clears a running timed event when the events consent is removed", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true, consents: ["events"] });
            Countly.start_event("timed");
            Countly.remove_consent("events");
            Countly.add_consent("events");
            Countly.end_event("timed");
            waiting((queues) => {
                expect(queues.eventQ.map((e) => e.key)).to.not.include("timed");
            });
        });
    });

    it("ignores the legacy rating calls with only the feedback consent", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.add_consent("feedback");
            Countly.recordRatingWidgetWithID({ widget_id: "widget", rating: 4 });
            waiting((queues) => {
                expect(queues.eventQ.map((e) => e.key)).to.not.include("[CLY]_star_rating");
            });
        });
    });

    it("records the legacy rating calls with the star-rating consent", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.add_consent("star-rating");
            Countly.recordRatingWidgetWithID({ widget_id: "widget", rating: 4 });
            waiting((queues) => {
                expect(queues.eventQ.map((e) => e.key)).to.include("[CLY]_star_rating");
            });
        });
    });

    it("records a [CLY]_star_rating event of the app with the feedback consent, as with the star-rating consent", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.add_consent(["feedback", "events"]);
            Countly.add_event({ key: "[CLY]_star_rating", count: 1, segmentation: { widget_id: "widget", rating: 4, platform: "web", app_version: "1.0" } });
            waiting((queues) => {
                expect(queues.eventQ.map((e) => e.key)).to.include("[CLY]_star_rating");
            });
        });
    });

    it("sends no consent request while consent is not required", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({});
            Countly.add_consent("events");
            Countly.remove_consent("events");
            waiting((queues) => {
                expect(queues.requestQ.filter((r) => r.consent)).to.have.length(0);
            });
        });
    });

    it("sends the consent request while consent is required", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.add_consent("events");
            waiting((queues) => {
                expect(queues.requestQ.filter((r) => r.consent).map((r) => JSON.parse(r.consent).events)).to.deep.equal([true]);
            });
        });
    });
});
