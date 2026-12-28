/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

const SERVER = "https://your.domain.count.ly";
const NPS = { _id: "nps1", type: "nps", name: "n", tg: [] };
const SURVEY = { _id: "survey1", type: "survey", name: "s", tg: [], appearance: { position: "bLeft" }, showPolicy: "onAbandon" };
const NEW_RATING = { _id: "rating2", type: "rating", name: "r", tg: [], appearance: { text: "Rate us", text_color: "ffffff", bg_color: "000000", position: "mleft", size: "m" } };
const RATING = { _id: "rating1", is_active: "true", hide_sticker: false, target_page: "all", target_devices: { desktop: true, phone: true, tablet: true }, trigger_button_text: "Rate us", trigger_font_color: "ffffff", trigger_bg_color: "000000", trigger_position: "mleft", trigger_size: "m" };
const widgetParts = "[id^='countly-surveys-wrapper-'], [id^='countly-ratings-wrapper-'], [id^='countly-iframe-wrapper-'], [id^='countly-feedback-sticker-'], #csbg, #cfbg, link[href*='/star-rating/stylesheets/'], link[href*='/surveys/stylesheets/']";
const visible = (id) => {
    var element = document.getElementById(id);
    return !!element && element.style.display !== "none";
};

// starts the SDK and gives the list of what it asks the server for
function start(options, answer) {
    var asked = [];
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: SERVER,
        device_id: "first",
        app_version: "1.0",
        fake_request_handler: (req) => {
            asked.push((req.params && (req.params.method || (req.params.events && "events"))) || req.functionName);
            return { status: 200, responseText: (answer && answer(req)) || "{\"result\":[]}" };
        }
    }, options || {}));
    return asked;
}

// answers the request for the widgets of enableRatingWidgets
function ratingAnswer(req) {
    return /multiple-widgets-by-id/.test(req.url) ? JSON.stringify([RATING]) : null;
}

function fromOtherTab(optedOut) {
    window.dispatchEvent(new StorageEvent("storage", { key: "TEST_APP_KEY/cly_ignore", newValue: String(optedOut), storageArea: window.localStorage }));
}

describe("A visitor who opted out", () => {
    beforeEach(() => {
        cy.intercept(SERVER + "/**", { statusCode: 200, headers: { "content-type": "text/html", "access-control-allow-origin": "*" }, body: "" });
    });
    afterEach(() => {
        document.querySelectorAll(widgetParts).forEach((element) => element.remove());
    });

    var user = 0;
    // each call with the function that gets its error, for a call that has a callback
    const calls = {
        "fetch_remote_config": (done) => Countly.fetch_remote_config((err) => done(err)),
        "remoteConfig.testingDownloadVariantInformation": (done) => Countly.remoteConfig.testingDownloadVariantInformation((result, err) => done(err)),
        "remoteConfig.testingDownloadExperimentInformation": (done) => Countly.remoteConfig.testingDownloadExperimentInformation((result, err) => done(err)),
        "remoteConfig.testingEnrollIntoVariant": (done) => Countly.remoteConfig.testingEnrollIntoVariant("key", "variant", (result, err) => done(err)),
        "get_available_feedback_widgets": (done) => Countly.get_available_feedback_widgets((list, err) => done(err)),
        "getFeedbackWidgetData": (done) => Countly.getFeedbackWidgetData(NPS, (data, err) => done(err)),
        "enrollUserToAb": () => Countly.enrollUserToAb(["key"]),
        "feedback.showNPS": () => Countly.feedback.showNPS(),
        "presentRatingWidgetWithID": () => Countly.presentRatingWidgetWithID("rating1"),
        "initializeRatingWidgets": () => Countly.initializeRatingWidgets(["rating1"]),
        "enableRatingWidgets": () => Countly.enableRatingWidgets({ popups: ["rating1"] }),
        "change_id without merge": () => Countly.change_id("user" + (++user), false),
        "change_id with merge": () => Countly.change_id("user" + (++user), true),
        "change_server_url": () => Countly.change_server_url("https://domain" + (++user) + ".count.ly"),
        "offline mode": () => {
            Countly.enable_offline_mode();
            Countly.disable_offline_mode("user" + (++user));
        }
    };
    const withCallback = Object.keys(calls).slice(0, 6);

    Object.keys(calls).forEach((name) => {
        it("causes no request with " + name + ", and does again after an opt-in", () => {
            hp.haltAndClearStorage(() => {
                var asked = start();
                var errors = [];
                cy.wait(300).then(() => {
                    Countly.opt_out();
                    asked.length = 0;
                    calls[name]((err) => errors.push(err && (err.message || err)));
                });
                cy.wait(600).then(() => {
                    expect(asked, "requests after the opt-out").to.deep.equal([]);
                    expect(errors, "what the callback got").to.deep.equal(withCallback.includes(name) ? ["The visitor is not tracked"] : []);
                    expect(document.querySelectorAll(widgetParts).length, "parts of widgets on the page").to.equal(0);
                    Countly.opt_in();
                    asked.length = 0;
                    calls[name](() => {});
                });
                cy.wait(600).then(() => {
                    expect(asked.length, "requests after the opt-in").to.be.greaterThan(0);
                });
            });
        });
    });

    [
        ["right after init", (init) => {
            init();
            Countly.opt_out();
        }],
        ["with a call that waited for init", (init) => {
            Countly.q = Countly.q || [];
            Countly.q.push(["opt_out"]);
            init();
        }]
    ].forEach(([when, run]) => ["", ", on a page in the background"].forEach((where) => {
        it("causes no request at all when they opt out " + when + where, () => {
            var seen = [];
            cy.intercept(SERVER + "/**", (req) => {
                seen.push(req.url + " " + req.body);
                req.reply({ statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { result: "Success" } });
            });
            hp.haltAndClearStorage(() => {
                if (where) {
                    cy.stub(document, "hidden").get(() => true);
                }
                run(() => Countly.init({ app_key: "TEST_APP_KEY", url: SERVER, remote_config: true }));
                cy.wait(1500).then(() => expect(seen, "requests").to.deep.equal([]));
            });
        });
    }));

    it("causes no request with any of these calls on a page that ignores them from the start", () => {
        hp.haltAndClearStorage(() => {
            var asked = start({ ignore_visitor: true });
            var errors = [];
            Object.keys(calls).filter((name) => !/change|offline/.test(name)).forEach((name) => calls[name]((err) => errors.push(err && (err.message || err))));
            Countly.present_feedback_widget(NPS);
            cy.wait(600).then(() => {
                expect(asked, "requests").to.deep.equal([]);
                expect(errors, "what the callbacks got").to.deep.equal(withCallback.map(() => "The visitor is not tracked"));
                expect(document.querySelectorAll(widgetParts).length, "parts of widgets on the page").to.equal(0);
            });
        });
    });

    [
        ["on this page", () => Countly.opt_out()],
        ["in another tab", () => fromOtherTab(true)]
    ].forEach(([where, optOut]) => {
        it("sees no widget any more after an opt-out " + where, () => {
            hp.haltAndClearStorage(() => {
                start({}, ratingAnswer);
                Countly.present_feedback_widget(NPS);
                Countly.enableRatingWidgets({ popups: ["rating1"] });
                cy.wait(300).then(() => {
                    expect(visible("countly-surveys-wrapper-nps1"), "the NPS widget").to.equal(true);
                    expect(visible("countly-feedback-sticker-rating1"), "the rating sticker").to.equal(true);
                    document.getElementById("countly-feedback-sticker-rating1").click();
                    expect(visible("countly-iframe-wrapper-rating1"), "the rating widget").to.equal(true);
                    optOut();
                    ["countly-surveys-wrapper-nps1", "csbg", "countly-feedback-sticker-rating1", "countly-iframe-wrapper-rating1", "cfbg"].forEach((id) => {
                        expect(visible(id), id + " after the opt-out").to.equal(false);
                    });
                });
            });
        });
    });

    it("leaves the widgets of another SDK instance on the page", () => {
        hp.haltAndClearStorage(() => {
            start();
            start({ app_key: "OTHER_APP_KEY" }, ratingAnswer);
            Countly.i.OTHER_APP_KEY.enableRatingWidgets({ popups: ["rating1"] });
            Countly.present_feedback_widget(NPS);
            cy.wait(300).then(() => {
                Countly.opt_out();
                expect(visible("countly-surveys-wrapper-nps1"), "the widget of the instance").to.equal(false);
                expect(visible("countly-feedback-sticker-rating1"), "the sticker of the other one").to.equal(true);
                Countly.i.OTHER_APP_KEY.opt_out();
                expect(visible("countly-feedback-sticker-rating1"), "the sticker after its own opt-out").to.equal(false);
            });
        });
    });

    [
        ["opt out", "opt in", {}, () => Countly.opt_out(), () => Countly.opt_in()],
        ["remove the consent", "give it", { require_consent: true }, () => Countly.remove_consent(["feedback", "star-rating"]), () => Countly.add_consent(["feedback", "star-rating"])]
    ].forEach(([leaving, coming, options, leave, comeBack]) => [
        ["a rating widget", "countly-feedback-sticker-rating2", "countly-ratings-wrapper-rating2", () => Countly.present_feedback_widget(NEW_RATING)],
        ["enableRatingWidgets", "countly-feedback-sticker-rating1", "countly-iframe-wrapper-rating1", () => Countly.enableRatingWidgets({ popups: ["rating1"] })]
    ].forEach(([from, sticker, wrapper, show]) => {
        it("sees no sticker of " + from + " after they " + leaving + ", and can use it again after they " + coming, () => {
            hp.haltAndClearStorage(() => {
                start(options, ratingAnswer);
                Countly.add_consent(["feedback", "star-rating"]);
                show();
                cy.wait(300).then(() => {
                    expect(visible(sticker), "the sticker").to.equal(true);
                    leave();
                    expect(visible(sticker), "the sticker after they " + leaving).to.equal(false);
                    comeBack();
                });
                cy.wait(300).then(() => {
                    expect(visible(sticker), "the sticker after they " + coming).to.equal(true);
                    document.getElementById(wrapper).style.display = "none";
                    document.getElementById(sticker).click();
                    expect(visible(wrapper), "the widget after a click").to.equal(true);
                });
            });
        });
    }));

    it("is tracked again in this tab after an opt-in in another one", () => {
        hp.haltAndClearStorage(() => {
            var asked = start();
            cy.wait(300).then(() => fromOtherTab(true));
            cy.wait(1200).then(() => {
                fromOtherTab(false);
                Countly.add_event({ key: "after_the_opt_in" });
                asked.length = 0;
            });
            cy.wait(1500).then(() => expect(asked, "requests after the opt-in").to.include("events"));
        });
    });

    it("gets no widget from present_feedback_widget, and does again after an opt-in", () => {
        hp.haltAndClearStorage(() => {
            start();
            Countly.opt_out();
            Countly.present_feedback_widget(NPS);
            expect(document.querySelectorAll(widgetParts).length, "parts of widgets after the opt-out").to.equal(0);
            Countly.opt_in();
            Countly.present_feedback_widget(NPS);
            expect(visible("countly-surveys-wrapper-nps1"), "the widget after the opt-in").to.equal(true);
        });
    });

    [
        ["opted out", {}, () => Countly.opt_out()],
        ["removed the feedback consent", { require_consent: true }, () => Countly.remove_consent("feedback")]
    ].forEach(([how, options, leave]) => {
        it("does not get a survey that waited for its moment when they " + how, () => {
            hp.haltAndClearStorage(() => {
                start(options);
                Countly.add_consent("feedback");
                Countly.present_feedback_widget(SURVEY);
                leave();
                document.dispatchEvent(new Event("mouseleave"));
                expect(document.getElementById("countly-surveys-wrapper-survey1").style.display, "the survey").to.not.equal("block");
            });
        });
    });

    [
        ["opted out", {}, () => Countly.opt_out()],
        ["removed the feedback consent", { require_consent: true }, () => Countly.remove_consent("feedback")]
    ].forEach(([how, options, leave]) => {
        it("does not get a rating widget that waited for the page to load when they " + how, () => {
            var state = "interactive";
            hp.haltAndClearStorage(() => {
                cy.stub(document, "readyState").get(() => state);
                start(options);
                Countly.add_consent("feedback");
                Countly.present_feedback_widget(NEW_RATING);
                leave();
                state = "complete";
                document.dispatchEvent(new Event("readystatechange"));
                expect(visible("countly-feedback-sticker-rating2"), "the sticker").to.equal(false);
            });
        });
    });

    it("gets no rating widget from an answer that comes after the opt-out", () => {
        cy.intercept("POST", SERVER + "/i*", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { v: 2, t: 1, c: {} } });
        cy.intercept("POST", SERVER + "/o/feedback/multiple-widgets-by-id", { delay: 700, statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: [RATING] }).as("rating");
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: "TEST_APP_KEY", url: SERVER });
            Countly.enableRatingWidgets({ popups: ["rating1"] });
            cy.wait(300).then(() => Countly.opt_out());
            cy.wait("@rating");
            cy.wait(300).then(() => expect(document.getElementById("countly-feedback-sticker-rating1"), "the sticker").to.not.exist);
        });
    });

    it("causes no request for the SDK behavior settings when their regular update is due", () => {
        // the interval of hours is shortened to half a second for the test
        const setTimeoutBefore = window.setTimeout;
        cy.stub(window, "setTimeout").callsFake((callback, delay, ...rest) => setTimeoutBefore(callback, delay >= 3600000 ? 500 : delay, ...rest));
        hp.haltAndClearStorage(() => {
            var asked = start();
            cy.wait(800).then(() => {
                expect(asked.filter((name) => name === "sc").length, "settings requests before the opt-out").to.be.greaterThan(1);
                Countly.opt_out();
                asked.length = 0;
            });
            cy.wait(1300).then(() => {
                expect(asked, "requests after the opt-out").to.deep.equal([]);
                Countly.opt_in();
            });
            cy.wait(800).then(() => {
                expect(asked, "requests after the opt-in").to.include("sc");
                Countly.halt();
            });
        });
    });

    it("sends nothing more of the queue when the opt-out comes while a content trigger sends it, and all of it after an opt-in", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: SERVER,
                behavior_settings: { c: { jte: ["journey_start"] } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => {
                    if (req.params && req.params.crash) {
                        Countly.opt_out();
                    }
                    sent.push(req.params && req.params.crash ? "crash" : req.params && req.params.events ? "events" : (req.params && req.params.method) || req.functionName);
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            cy.wait(300).then(() => {
                sent.length = 0;
                Countly.log_error({ stack: "error" });
                Countly.add_event({ key: "journey_start" });
            });
            cy.wait(1500).then(() => {
                expect(sent, "sent until the opt-out").to.deep.equal(["crash"]);
                Countly.opt_in();
            });
            cy.wait(1000).then(() => expect(sent, "sent after the opt-in").to.include("events"));
        });
    });
});
