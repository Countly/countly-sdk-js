/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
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

    it("enrolls the visitor in A/B tests only with the remote-config consent", () => {
        hp.haltAndClearStorage(() => {
            var enrolled = [];
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://example.count.ly",
                require_consent: true,
                consents: ["events"],
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "ab") {
                        enrolled.push(JSON.parse(req.params.keys));
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.enrollUserToAb(["without"]);
            Countly.add_consent("remote-config");
            Countly.enrollUserToAb(["with"]);
            cy.wrap(enrolled).should("have.length", 1).then(() => {
                expect(enrolled).to.deep.equal([["with"]]);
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

describe("Reactions to a removed consent", () => {
    it("ends the running session when the sessions consent is removed", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true, consents: ["sessions"] });
            Countly.begin_session();
            cy.wait(500).then(() => {
                Countly.remove_consent("sessions");
            });
            waiting((queues) => {
                expect(queues.requestQ.filter((r) => r.end_session).length, "end_session requests").to.equal(1);
            });
        });
    });

    it("ends the running view, with its duration, when the views consent is removed", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true, consents: ["views"] });
            Countly.track_view("page shown before the removal");
            cy.wait(500).then(() => {
                Countly.remove_consent("views");
            });
            waiting((queues) => {
                var ended = queues.eventQ.filter((e) => e.key === "[CLY]_view" && typeof e.dur !== "undefined");
                expect(ended.map((e) => e.segmentation.name), "the ended view").to.deep.equal(["page shown before the removal"]);
            });
        });
    });

    it("clears the breadcrumbs and the location, and sends a location erase request, so they do not go out after consent comes back", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true, consents: ["crashes", "location"], country_code: "tr", city: "Istanbul" });
            Countly.add_log("breadcrumb before the removal");
            Countly.remove_consent(["crashes", "location"]);
            Countly.add_consent(["crashes", "location"]);
            Countly.log_error(new Error("after the consent came back"));
            waiting((queues) => {
                var crashes = queues.requestQ.filter((r) => r.crash).map((r) => JSON.parse(r.crash));
                expect(crashes.length, "crash reports").to.equal(1);
                expect(crashes[0]._logs || "", "the breadcrumbs of the crash").to.not.contain("breadcrumb before the removal");
                expect(queues.requestQ.filter((r) => r.location === "").length, "location erase requests").to.equal(1);
                expect(queues.requestQ.filter((r) => r.country_code === "tr" || r.city === "Istanbul").length, "requests with the old location").to.equal(0);
            });
        });
    });

    it("closes a feedback widget on the page when the feedback consent is removed", () => {
        hp.haltAndClearStorage(() => {
            document.querySelectorAll("[id^='countly-surveys-wrapper']").forEach((element) => element.remove());
            initKeeping({ require_consent: true, consents: ["feedback"] });
            Countly.present_feedback_widget({ _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "nps", name: "NPS" });
            cy.wait(500).then(() => {
                var wrapper = document.getElementById("countly-surveys-wrapper-aaaaaaaaaaaaaaaaaaaaaaa1");
                expect(wrapper.style.display, "the widget before the removal").to.equal("block");
                Countly.remove_consent("feedback");
                expect(wrapper.style.display, "the widget after the removal").to.equal("none");
            });
        });
    });
});

describe("The consent of a feature group", () => {
    var groups = { activity: ["sessions", "events"], interaction: "clicks", all: ["activity", "interaction"], mixed: ["views", "not_a_feature"] };

    function given() {
        return Object.keys(groups).filter((group) => Countly.check_consent(group));
    }

    it("is given only while every feature in it has consent", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.group_features(groups);
            expect(given(), "at the start").to.deep.equal([]);
            Countly.add_consent("activity");
            expect(given(), "after consent for one group").to.deep.equal(["activity"]);
            Countly.remove_consent("events");
            expect(given(), "after the removal of one feature in it").to.deep.equal([]);
            Countly.add_consent(["events", "clicks", "views"]);
            expect(given(), "after consent for every feature by its own name").to.deep.equal(["activity", "interaction", "all", "mixed"]);
            Countly.remove_consent("all");
            expect(given(), "after the removal of a group").to.deep.equal(["mixed"]);
        });
    });

    it("does not count as a consent once it is removed", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.group_features(groups);
            expect(Countly.check_any_consent()).to.equal(false);
            Countly.add_consent("activity");
            expect(Countly.check_any_consent()).to.equal(true);
            Countly.remove_consent("activity");
            expect(Countly.check_any_consent()).to.equal(false);
        });
    });

    it("is not given for groups that contain only each other", () => {
        hp.haltAndClearStorage(() => {
            initKeeping({ require_consent: true });
            Countly.group_features({ one: ["two"], two: ["one"] });
            expect(Countly.check_consent("one")).to.equal(false);
        });
    });
});
