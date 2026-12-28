/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

var sent = [];

// the SDK with the temporary consent mode, whose requests are answered in the page and kept in "sent"
function init(options, settings) {
    sent = [];
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        require_consent: true,
        enable_temp_consent_mode: true,
        debug: true,
        fake_request_handler: (req) => {
            sent.push(req.params);
            return { status: 200, responseText: req.params.method === "sc" ? settings || "{\"v\":1,\"t\":1,\"c\":{}}" : "{\"result\":\"Success\"}" };
        }
    }, options || {}));
}

function visit() {
    Countly.track_sessions();
    Countly.track_pageview("/home");
    Countly.add_event({ key: "before_decision" });
    Countly.user_details({ name: "Ada" });
    Countly.log_error(new Error("early"));
}

var eventsSent = () => sent.filter((p) => p.events).reduce((all, p) => all.concat(JSON.parse(p.events)), []);
var keysSent = () => eventsSent().map((e) => e.key);
var recorded = () => sent.filter((p) => p.begin_session || p.events || p.user_details || p.crash);
var stored = () => JSON.stringify([Object.assign({}, localStorage), Object.assign({}, sessionStorage)]);

describe("Temporary consent mode", () => {
    it("records before the decision, but sends nothing and stores only the device ID", () => {
        hp.haltAndClearStorage(() => {
            init();
            visit();
            cy.wait(1500).then(() => {
                expect(sent, "sent before the decision").to.deep.equal([]);
                expect(Object.keys(localStorage).sort()).to.deep.equal([hp.appKey + "/cly_id", hp.appKey + "/cly_id_type"]);
                expect(stored()).to.not.contain("before_decision").and.to.not.contain("Ada");
                expect(Countly._internals.getLocalQueues().requestQ.length, "requests in memory").to.be.above(2);
                expect(Countly.check_consent("events")).to.equal(false);
                expect(Countly.check_any_consent()).to.equal(false);
            });
        });
    });

    it("sends all of it once the visitor accepts, with the time it was recorded", () => {
        hp.haltAndClearStorage(() => {
            init();
            visit();
            var visitedAt = Date.now();
            var decidedAt;
            cy.wait(1000).then(() => {
                decidedAt = Date.now();
                Countly.add_all_consents();
                expect(Countly.check_consent("events")).to.equal(true);
                Countly.add_event({ key: "after_decision" });
            });
            cy.wait(3000).then(() => {
                expect(sent.filter((p) => p.begin_session), "sessions").to.have.length(1);
                expect(recorded()[0].begin_session, "the first recorded request").to.equal(1);
                expect(keysSent()).to.include.members(["[CLY]_view", "before_decision", "after_decision"]);
                expect(sent.filter((p) => p.user_details && p.user_details.indexOf("Ada") !== -1)).to.have.length(1);
                expect(sent.filter((p) => p.crash)).to.have.length(1);
                var event = eventsSent().filter((e) => e.key === "before_decision")[0];
                expect(event.timestamp).to.be.at.least(visitedAt - 100).and.to.be.below(decidedAt);
                expect(sent.some((p) => p.method === "sc"), "the settings are fetched").to.equal(true);
                expect(sent.some((p) => p.hc), "the health check is sent").to.equal(true);
                var consent = JSON.parse(sent.filter((p) => p.consent)[0].consent);
                expect(Object.keys(consent).every((feature) => consent[feature] === true)).to.equal(true);
            });
        });
    });

    it("keeps the metrics of recordMetrics too, with the values of the call, until the visitor accepts", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.recordMetrics({ _store: "before_decision" });
            cy.wait(1500).then(() => {
                expect(sent, "sent before the decision").to.deep.equal([]);
                Countly.add_all_consents();
            });
            cy.wait(2000).then(() => {
                var metrics = sent.filter((p) => p.metrics && !p.hc).map((p) => JSON.parse(p.metrics)).filter((m) => m._store === "before_decision");
                expect(metrics).to.have.length(1);
                expect(metrics[0]).to.include.keys("_resolution", "_locale", "_ua");
            });
        });
    });

    it("sends all of it when consent is no longer required, as another tab of the site learned from the server", () => {
        hp.haltAndClearStorage(() => {
            // the server gives every tab the same settings
            var settings = "{\"v\":1,\"t\":1,\"c\":{\"cr\":false}}";
            init({}, settings);
            visit();
            cy.wait(1000).then(() => {
                expect(sent, "sent before that").to.deep.equal([]);
                Countly._internals.onStorageChange("cly_config", settings);
                Countly.add_event({ key: "after_that" });
            });
            cy.wait(2500).then(() => {
                expect(recorded().filter((p) => p.begin_session).length, "sessions").to.equal(1);
                expect(keysSent().filter((key) => key === "before_decision" || key === "after_that")).to.deep.equal(["before_decision", "after_that"]);
                expect(JSON.parse(sent.filter((p) => p.user_details)[0].user_details).name).to.equal("Ada");
                expect(sent.filter((p) => p.crash).length, "crashes").to.equal(1);
                expect(sent.filter((p) => p.method === "sc").length, "the settings request that waited").to.equal(1);
            });
        });
    });

    it("deletes all of it when the visitor refuses, and records nothing after that until the consent is given", () => {
        hp.haltAndClearStorage(() => {
            init();
            visit();
            cy.wait(1000).then(() => {
                Countly.remove_all_consents();
                Countly.add_event({ key: "after_refusal" });
            });
            cy.wait(2500).then(() => {
                expect(recorded(), "recorded data sent").to.deep.equal([]);
                var consent = JSON.parse(sent.filter((p) => p.consent)[0].consent);
                expect(Object.keys(consent).some((feature) => consent[feature])).to.equal(false);
                expect(stored()).to.not.contain("before_decision").and.to.not.contain("after_refusal");
                Countly.add_all_consents();
                Countly.add_event({ key: "with_consent" });
            });
            cy.wait(3500).then(() => {
                expect(keysSent()).to.include("with_consent").and.to.not.include("before_decision");
                expect(sent.filter((p) => p.begin_session), "a session after the consent").to.have.length(1);
            });
        });
    });

    it("records a rage click before the decision, and makes none of clicks from before a refusal", () => {
        hp.haltAndClearStorage(() => {
            var button = document.body.appendChild(document.createElement("button"));
            var click = (times) => {
                for (var i = 1; i <= times; i++) {
                    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: i }));
                }
            };
            var rageClicks = () => eventsSent().filter((e) => e.key === "[CLY]_action" && e.segmentation.type === "rage_click");
            init();
            Countly.track_clicks(null, { rage: true });
            click(4);
            cy.wait(1000).then(() => {
                expect(sent, "sent before the decision").to.deep.equal([]);
                Countly.add_all_consents();
            });
            cy.wait(2500).then(() => {
                expect(rageClicks(), "rage clicks after the visitor accepted").to.have.length(1);
            });
            cy.then(() => hp.haltAndClearStorage(() => {
                init();
                Countly.track_clicks(null, { rage: true });
                click(3);
                Countly.remove_all_consents();
                Countly.add_all_consents();
                click(1);
                Countly.add_event({ key: "with_consent" });
                cy.wait(2500).then(() => {
                    button.remove();
                    expect(keysSent()).to.include("with_consent");
                    expect(rageClicks(), "rage clicks that began before the refusal").to.have.length(0);
                });
            }));
        });
    });

    it("records the events of AI models before the decision", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.add_event({ key: "[CLY]_llm_interaction" });
            Countly.add_all_consents();
            cy.wait(2500).then(() => {
                expect(keysSent()).to.include("[CLY]_llm_interaction");
            });
        });
    });

    it("marks a view before track_sessions as the start of the visit, also before the decision", () => {
        hp.haltAndClearStorage(() => {
            init({ manual_session_control: undefined });
            Countly.track_pageview("/landing");
            Countly.track_sessions();
            Countly.track_pageview("/second");
            Countly.add_all_consents();
            cy.wait(2500).then(() => {
                var views = eventsSent().filter((e) => e.key === "[CLY]_view" && e.segmentation.visit);
                expect(views.map((e) => e.segmentation.name + (e.segmentation.start ? " start" : ""))).to.deep.equal(["/landing start", "/second"]);
            });
        });
    });

    it("takes only a decision about all features; Countly.features and a group with every feature count as one", () => {
        hp.haltAndClearStorage(() => {
            init();
            visit();
            Countly.add_consent("events");
            Countly.remove_consent(["views", "sessions"]);
            Countly.set_consent("users", true);
            cy.wait(1000).then(() => {
                expect(sent).to.deep.equal([]);
                Countly.q.push(["add_consent", Countly.features]);
            });
            cy.wait(3500).then(() => {
                expect(keysSent()).to.include("before_decision");
            });
            cy.then(() => hp.haltAndClearStorage(() => {
                init();
                visit();
                Countly.group_features({ all: Countly.features });
                Countly.add_consent("all");
                cy.wait(3500).then(() => {
                    expect(keysSent()).to.include("before_decision");
                });
            }));
        });
    });

    it("sends the requests and events of an earlier page with consent as usual", () => {
        hp.haltAndClearStorage(() => {
            sessionStorage.setItem(hp.appKey + "/cly_queue", JSON.stringify([{ app_key: hp.appKey, device_id: "x", t: 0, timestamp: Date.now(), from_earlier_page: 1 }]));
            sessionStorage.setItem(hp.appKey + "/cly_event", JSON.stringify([{ key: "event_of_earlier_page", count: 1, timestamp: Date.now(), hour: 1, dow: 1 }]));
            init();
            visit();
            cy.wait(3000).then(() => {
                expect(sent.filter((p) => p.from_earlier_page)).to.have.length(1);
                expect(keysSent()).to.deep.equal(["event_of_earlier_page"]);
            });
        });
    });

    it("asks again for the next visitor after a device ID change without merge", () => {
        hp.haltAndClearStorage(() => {
            init({ device_id: "first" });
            Countly.add_event({ key: "undecided_first" });
            Countly.change_id("second", false);
            Countly.add_event({ key: "undecided_second" });
            Countly.add_all_consents();
            Countly.add_event({ key: "accepted_second" });
            Countly.change_id("third", false);
            Countly.add_event({ key: "undecided_third" });
            cy.wait(6000).then(() => {
                expect(keysSent()).to.include.members(["undecided_second", "accepted_second"]);
                expect(keysSent()).to.not.include("undecided_first").and.to.not.include("undecided_third");
                expect(sent.filter((p) => p.device_id === "third"), "requests of the third visitor").to.deep.equal([]);
            });
        });
    });

    it("sends nothing for an ignored visitor, also with the consent", () => {
        hp.haltAndClearStorage(() => {
            init({ ignore_visitor: true });
            visit();
            Countly.add_all_consents();
            cy.wait(2500).then(() => {
                expect(sent).to.deep.equal([]);
            });
        });
    });

    [
        { name: "flush_queues discards what waits for the decision", change: () => Countly.flush_queues(), apps: [] },
        {
            name: "remove_different_app_keys_from_queue drops what waits for the decision and is of another app", apps: [],
            change: () => {
                Countly.change_app_key("NEW_APP");
                Countly.remove_different_app_keys_from_queue();
            }
        },
        {
            name: "replace_all_app_keys_in_queue_with_current_app_key gives what waits for the decision to the new app", apps: ["NEW_APP"],
            change: () => {
                Countly.change_app_key("NEW_APP");
                Countly.replace_all_app_keys_in_queue_with_current_app_key();
            }
        }
    ].forEach(({ name, change, apps }) => {
        it(name, () => {
            hp.haltAndClearStorage(() => {
                init();
                visit();
                var changedAt;
                cy.wait(1000).then(() => {
                    changedAt = Date.now();
                    change();
                    Countly.add_event({ key: "after_the_call" });
                    Countly.add_all_consents();
                });
                cy.wait(2000).then(() => {
                    expect(keysSent()).to.include("after_the_call");
                    var early = sent.filter((p) => p.events && p.events.indexOf("before_decision") !== -1);
                    expect(early.map((p) => p.app_key), "apps that got the event from before the call").to.deep.equal(apps);
                    if (apps.length) {
                        expect(recorded().every((p) => p.app_key === "NEW_APP"), "all of it goes to the new app").to.equal(true);
                    }
                    else {
                        expect(recorded().filter((p) => p.timestamp < changedAt), "recorded before the call").to.deep.equal([]);
                    }
                });
            });
        });
    });

    it("keeps a limited number of requests in memory", () => {
        hp.haltAndClearStorage(() => {
            init({ queue_size: 5 });
            for (var i = 0; i < 12; i++) {
                Countly.userData.set("n", i);
                Countly.userData.save();
            }
            cy.wait(1500).then(() => {
                var kept = Countly._internals.getLocalQueues().requestQ;
                expect(kept).to.have.length(5);
                expect(JSON.parse(kept[4].user_details).custom.n).to.equal(11);
            });
        });
    });

    it("has no effect without require_consent, and give_all_consents decides at init", () => {
        hp.haltAndClearStorage(() => {
            init({ require_consent: false });
            Countly.add_event({ key: "not_required" });
            cy.wait(3000).then(() => {
                expect(keysSent()).to.include("not_required");
            });
            cy.then(() => hp.haltAndClearStorage(() => {
                init({ give_all_consents: true });
                Countly.add_event({ key: "given_at_init" });
                cy.wait(3000).then(() => {
                    expect(keysSent()).to.include("given_at_init");
                    expect(Countly.check_consent("events")).to.equal(true);
                });
            }));
        });
    });
});
