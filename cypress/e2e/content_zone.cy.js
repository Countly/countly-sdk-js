/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

var contentAnswer = JSON.stringify({ html: "https://your.domain.count.ly/_external/content?id=1", geo: { l: { x: 0, y: 0, w: 100, h: 100 }, p: { x: 0, y: 0, w: 100, h: 100 } } });

// answers content requests with content when hasContent() says so, and counts them
function initWithContent(hasContent) {
    var counts = { content: 0 };
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        debug: true,
        test_mode_eq: true,
        fake_request_handler: (req) => {
            if (req.params && req.params.method === "queue") {
                counts.content++;
                return { status: 200, responseText: hasContent() ? contentAnswer : "{}" };
            }
            return { status: 200, responseText: "{\"result\":\"Success\"}" };
        }
    });
    return counts;
}

function contentFrame() {
    return document.getElementById("cly-content-iframe");
}

// a message the shown content sends to the page
function fromContent(data) {
    window.dispatchEvent(new MessageEvent("message", { data: data, origin: "https://your.domain.count.ly", source: contentFrame().contentWindow }));
}

describe("Leaving the content zone", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("keeps the zone left when it is left during the first seconds", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            Countly.content.enterContentZone();
            Countly.content.exitContentZone();
            cy.wait(5500).then(() => {
                expect(counts.content, "content requests after leaving").to.equal(0);
                expect(contentFrame(), "content after leaving").to.not.exist;
            });
        });
    });

    it("keeps the zone left when it is left right after a refresh", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => false);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => counts.content === 1, "the zone was entered").then(() => {
                expect(counts.content, "the zone was entered").to.equal(1);
                Countly.content.refreshContentZone();
                Countly.content.exitContentZone();
                cy.wait(1500).then(() => {
                    expect(counts.content, "content requests after leaving").to.equal(1);
                });
            });
        });
    });

    it("closes the content on screen", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                expect(contentFrame(), "content is shown").to.exist;
                Countly.content.exitContentZone();
                expect(contentFrame(), "content after leaving").to.not.exist;
                cy.wait(1500).then(() => {
                    expect(counts.content, "content requests after leaving").to.equal(1);
                });
            });
        });
    });

    it("does not show content that arrives after the zone is left, until the zone is entered again", () => {
        var leaveWhileOnItsWay = true;
        hp.haltAndClearStorage(() => {
            initWithContent(() => {
                if (leaveWhileOnItsWay) {
                    leaveWhileOnItsWay = false;
                    // the visitor leaves the zone while this request is on its way
                    Countly.content.exitContentZone();
                }
                return true;
            });
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !leaveWhileOnItsWay, "the zone was entered").then(() => {
                expect(contentFrame(), "content that arrived after leaving").to.not.exist;
                Countly.content.enterContentZone();
                cy.wait(500).then(() => {
                    expect(contentFrame(), "content once the zone is entered again").to.exist;
                });
            });
        });
    });
});

describe("Refreshing the content zone", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("does nothing while content is shown, so that no second one is asked for", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                var shown = contentFrame();
                Countly.content.refreshContentZone();
                cy.wait(2000).then(() => {
                    expect(counts.content, "content requests").to.equal(1);
                    expect(contentFrame(), "the content on the page").to.equal(shown);
                    expect(document.querySelectorAll("#cly-content-iframe").length, "contents on the page").to.equal(1);
                    fromContent({ close: 1 });
                    Countly.content.refreshContentZone();
                });
                cy.wait(2000).then(() => {
                    expect(counts.content, "content requests after it was closed").to.equal(2);
                    Countly.content.exitContentZone();
                });
            });
        });
    });
});

describe("Device ID change without merge", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("leaves the content zone and closes the previous user's content", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                expect(contentFrame(), "content is shown").to.exist;
                Countly.change_id("next user", false);
                expect(contentFrame(), "content after the change").to.not.exist;
                cy.wait(1500).then(() => {
                    expect(counts.content, "content requests after the change").to.equal(1);
                });
            });
        });
    });

    it("does not show the previous user's content that arrives after the change", () => {
        var changeWhileOnItsWay = true;
        hp.haltAndClearStorage(() => {
            initWithContent(() => {
                if (changeWhileOnItsWay) {
                    changeWhileOnItsWay = false;
                    Countly.change_id("next user", false);
                }
                return true;
            });
            Countly.content.enterContentZone();
            cy.wait(5500).then(() => {
                expect(contentFrame(), "the previous user's content").to.not.exist;
            });
        });
    });
});

describe("Content for a visitor who opts out", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    function fromOtherTab(optedOut) {
        window.dispatchEvent(new StorageEvent("storage", { key: "TEST_APP_KEY/cly_ignore", newValue: String(optedOut), storageArea: window.localStorage }));
    }

    [
        ["on this page", () => Countly.opt_out(), () => Countly.opt_in()],
        ["in another tab", () => fromOtherTab(true), () => fromOtherTab(false)]
    ].forEach(([where, optOut, optIn]) => {
        it("closes and is not asked for after an opt-out " + where + ", and comes again after an opt-in", () => {
            hp.haltAndClearStorage(() => {
                var counts = initWithContent(() => true);
                Countly.content.enterContentZone();
                hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                    optOut();
                    expect(contentFrame(), "content after the opt-out").to.not.exist;
                    Countly.content.refreshContentZone();
                });
                cy.wait(2000).then(() => {
                    expect(counts.content, "content requests after the opt-out").to.equal(1);
                    optIn();
                });
                hp.waitForContentZone(() => !!contentFrame(), "content after the opt-in").then(() => {
                    expect(counts.content, "content requests after the opt-in").to.equal(2);
                    Countly.content.exitContentZone();
                });
            });
        });
    });

    it("is not asked for after an opt-in when the site had left the content zone", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            cy.wait(4200).then(() => {
                Countly.content.enterContentZone();
                Countly.content.exitContentZone();
                Countly.opt_out();
                Countly.opt_in();
            });
            cy.wait(500).then(() => {
                expect(counts.content, "content requests").to.equal(1);
                expect(contentFrame(), "content").to.not.exist;
            });
        });
    });

    it("is not shown when it arrives after the opt-out", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => {
                Countly.opt_out();
                return true;
            });
            Countly.content.enterContentZone();
            cy.wait(5500).then(() => {
                expect(counts.content, "content requests").to.equal(1);
                expect(contentFrame(), "content that arrives after the opt-out").to.not.exist;
            });
        });
    });
});

describe("More than one content", () => {
    const SERVER = "https://your.domain.count.ly";
    const frames = () => Array.from(document.querySelectorAll("#cly-content-iframe"));
    const shown = () => frames().map((frame) => new URL(frame.src).searchParams.get("id") + (frame.style.visibility === "hidden" ? " hidden" : ""));
    const answerFor = (id) => JSON.stringify({ html: SERVER + "/_external/content?id=" + id, geo: { l: { x: 0, y: 0, w: 100, h: 100 }, p: { x: 0, y: 0, w: 100, h: 100 } } });

    beforeEach(() => {
        cy.intercept(SERVER + "/_external/content*", { statusCode: 200, headers: { "content-type": "text/html" }, body: "<html><body>content</body></html>" });
    });
    afterEach(() => {
        frames().forEach((frame) => frame.remove());
    });

    [["", false], [", also after the page wrote its HTML again", true]].forEach(([when, rewritten]) => it("shows the content of two instances, and each records and closes its own" + when, () => {
        hp.haltAndClearStorage(() => {
            ["app_one", "app_two"].forEach((app) => {
                Countly.init({
                    manual_session_control: true,
                    app_key: app,
                    url: SERVER,
                    test_mode: true,
                    test_mode_eq: true,
                    fake_request_handler: (req) => ({ status: 200, responseText: req.params && req.params.method === "queue" ? answerFor(app) : "{\"result\":\"Success\"}" })
                });
                Countly.i[app].content.enterContentZone();
            });
            hp.waitForContentZone(() => shown().join() === "app_one,app_two", "both contents are visible").then(() => {
                var send = (frame, data) => window.dispatchEvent(new MessageEvent("message", { data: data, origin: SERVER, source: frame.contentWindow }));
                var recorded = (app) => Countly.i[app]._internals.getEventQueue().map((e) => e.key);
                if (rewritten) {
                    frames().forEach((frame) => frame.replaceWith(frame.cloneNode()));
                }
                var [one, two] = frames();
                send(one, { event: [{ key: "from_one" }] });
                send(two, { event: [{ key: "from_two" }] });
                expect(recorded("app_one"), "events of the first").to.deep.equal(["from_one"]);
                expect(recorded("app_two"), "events of the second").to.deep.equal(["from_two"]);
                send(two, { close: 1 });
                expect(shown(), "after the second closed").to.deep.equal(["app_one"]);
                Countly.i.app_two.content.exitContentZone();
                expect(shown(), "after the second instance left its zone").to.deep.equal(["app_one"]);
                Countly.i.app_one.content.exitContentZone();
                expect(shown(), "after the first instance left its zone").to.deep.equal([]);
            });
        });
    }));

    it("asks for no more content while one is on the screen, also when it came before the content zone started", () => {
        // the interval of 15 seconds is shortened to 1 second for the test
        const setIntervalBefore = window.setInterval;
        cy.stub(window, "setInterval").callsFake((callback, delay, ...rest) => setIntervalBefore(callback, delay === 15000 ? 1000 : delay, ...rest));
        var asked = 0;
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: SERVER,
                behavior_settings: { c: { jte: ["journey_start"], czi: 15 } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => ({ status: 200, responseText: req.params && req.params.method === "queue" ? (++asked === 1 ? answerFor("item1") : "{}") : "{\"result\":\"Success\"}" })
            });
            Countly.content.enterContentZone();
            // the zone starts 4 seconds after init, the journey brings its content before that
            Countly.add_event({ key: "journey_start" });
            cy.wait(7000).then(() => {
                expect(shown(), "the contents on the page").to.deep.equal(["item1"]);
                expect(asked, "content requests while it is on the screen").to.equal(1);
                window.dispatchEvent(new MessageEvent("message", { data: { close: 1 }, origin: SERVER, source: frames()[0].contentWindow }));
                expect(shown(), "after it closed").to.deep.equal([]);
            });
            cy.wait(2500).then(() => {
                // one timer asks, so two or three times by now
                expect(asked - 1, "content requests after it closed").to.be.within(2, 3);
                Countly.content.exitContentZone();
            });
        });
    });

    it("asks again for a trigger that came while a request was on its way, when that one brings nothing", () => {
        var asked = 0;
        cy.intercept("POST", SERVER + "/i*", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk/content", (req) => {
            asked++;
            req.reply({ delay: asked === 1 ? 3500 : 50, statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: asked === 1 ? { result: "No content block found!" } : answerFor("second") });
        });
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: SERVER,
                behavior_settings: { c: { jte: ["first_event", "second_event"] } },
                disable_sdk_behavior_settings_updates: true
            });
            Countly.add_event({ key: "first_event" });
            hp.waitForContentZone(() => asked === 1, "the first event asks for content").then(() => Countly.add_event({ key: "second_event" }));
            hp.waitForContentZone(() => shown().join() === "second", "the content of the second event").then(() => {
                expect(asked, "content requests").to.equal(2);
                Countly.content.exitContentZone();
            });
        });
    });

    it("asks for one content at a time, so that each one shows", () => {
        var given = 0;
        cy.intercept("POST", SERVER + "/i*", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk/content", (req) => req.reply({ delay: 1500, statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: answerFor("item" + (++given)) }));
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: SERVER,
                behavior_settings: { c: { jte: ["journey_start"] } },
                disable_sdk_behavior_settings_updates: true
            });
            Countly.content.enterContentZone();
            // a content trigger while the zone's own request is on its way
            hp.waitForContentZone(() => given === 1, "the zone asks for content").then(() => Countly.add_event({ key: "journey_start" }));
            cy.wait(3500).then(() => {
                expect(shown(), "the contents on the page").to.deep.equal(["item1"]);
                expect(given, "content items the server gave").to.equal(1);
                Countly.content.exitContentZone();
            });
        });
    });

    it("is asked for at once for the next user, also while a request for the previous one is on its way", () => {
        var asked = [];
        cy.intercept("POST", SERVER + "/i*", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk", { statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { v: 2, t: 1, c: {} } });
        cy.intercept("POST", SERVER + "/o/sdk/content", (req) => {
            asked.push(new URLSearchParams(req.body).get("device_id"));
            req.reply({ delay: asked.length === 1 ? 3000 : 50, statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: answerFor("for " + asked[asked.length - 1]) });
        });
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: "TEST_APP_KEY", url: SERVER, device_id: "first" });
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => asked.length === 1, "the zone asks for content").then(() => {
                Countly.change_id("next", false);
                Countly.content.enterContentZone();
            });
            hp.waitForContentZone(() => shown().join() === "for next", "the next user's content").then(() => {
                expect(asked).to.deep.equal(["first", "next"]);
            });
            cy.wait(3000).then(() => {
                expect(shown(), "after the answer for the first user").to.deep.equal(["for next"]);
                Countly.content.exitContentZone();
            });
        });
    });

    it("closes content that the page put into a new frame", () => {
        hp.haltAndClearStorage(() => {
            initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                // as when the page writes its HTML again
                contentFrame().replaceWith(contentFrame().cloneNode());
                fromContent({ close: 1 });
                expect(contentFrame(), "the content").to.not.exist;
                Countly.content.exitContentZone();
            });
        });
    });

    it("leaves the page when the SDK is reset, and none comes after that", () => {
        hp.haltAndClearStorage(() => {
            var counts = initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                Countly.halt();
                expect(contentFrame(), "the content").to.not.exist;
                cy.wait(1500).then(() => {
                    expect(counts.content, "content requests").to.equal(1);
                    expect(contentFrame(), "the content later").to.not.exist;
                });
            });
        });
    });
});

describe("Messages from content", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("are handled once, however many contents were shown before", () => {
        hp.haltAndClearStorage(() => {
            initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "first content is shown").then(() => {
                expect(contentFrame(), "first content is shown").to.exist;
                fromContent({ close: 1 });
                expect(contentFrame(), "first content is closed").to.not.exist;
                Countly.content.refreshContentZone();
                cy.wait(1500).then(() => {
                    expect(contentFrame(), "second content is shown").to.exist;
                    fromContent({ event: [{ key: "from_content" }] });
                    var recorded = Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === "from_content");
                    expect(recorded.length).to.equal(1);
                    Countly.content.exitContentZone();
                });
            });
        });
    });

    it("record an event sent on its own, as they do one sent in a list", () => {
        hp.haltAndClearStorage(() => {
            initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "content is shown").then(() => {
                expect(contentFrame(), "content is shown").to.exist;
                fromContent({ event: { key: "single_from_content" } });
                fromContent({ event: [{ key: "listed_from_content" }] });
                var keys = Countly._internals.getLocalQueues().eventQ.map((e) => e.key);
                expect(keys).to.include("single_from_content");
                expect(keys).to.include("listed_from_content");
                Countly.content.exitContentZone();
            });
        });
    });
});

describe("Journey content", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("waits for enterContentZone once the zone was left", () => {
        var counts = { content: 0 };
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["journey_start"] } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "queue") {
                        counts.content++;
                        return { status: 200, responseText: contentAnswer };
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.content.exitContentZone();
            Countly.add_event({ key: "journey_start" });
            cy.wait(2000).then(() => {
                expect(counts.content, "journey content requests after leaving").to.equal(0);
                expect(contentFrame(), "journey content after leaving").to.not.exist;
                // the zone itself waits 4 s after init, so what comes next is the journey's
                Countly.content.enterContentZone();
                Countly.add_event({ key: "journey_start" });
                cy.wait(1500).then(() => {
                    expect(counts.content, "journey content requests after entering again").to.be.greaterThan(0);
                    expect(contentFrame(), "journey content after entering again").to.exist;
                });
            });
        });
    });

    it("keeps coming for the next user after a device ID change on a site that does not use the content zone", () => {
        var counts = { content: 0 };
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["journey_start"] } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "queue") {
                        counts.content++;
                        return { status: 200, responseText: contentAnswer };
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.change_id("next user", false);
            Countly.add_event({ key: "journey_start" });
            cy.wait(1500).then(() => {
                expect(counts.content, "journey content requests for the next user").to.be.greaterThan(0);
                expect(contentFrame(), "journey content for the next user").to.exist;
            });
        });
    });

    it("is asked for once what waited in the shared storage since a failed send went out before the journey event", () => {
        var counts = { content: 0 };
        var failing = true;
        var sentKeys = [];
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                debug: true,
                interval: 10000,
                fail_timeout: 1,
                behavior_settings: { c: { jte: ["journey_start"] } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "queue") {
                        counts.content++;
                        return { status: 200, responseText: "{}" };
                    }
                    if (req.params && typeof req.params.events === "string") {
                        if (failing) {
                            return { status: 0, responseText: "" };
                        }
                        sentKeys.push(JSON.parse(req.params.events).map((e) => e.key).join(","));
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            cy.wait(1000).then(() => {
                // leaving the tab sends what it holds, which fails, so it waits in the shared storage
                Countly.add_event({ key: "before_the_journey" });
                Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
                document.dispatchEvent(new Event("visibilitychange"));
                // back in front without a visibility change, before the slow heartbeat comes
                delete document.hidden;
                failing = false;
            });
            cy.wait(2500).then(() => {
                Countly.add_event({ key: "journey_start" });
            });
            cy.wait(2500).then(() => {
                expect(sentKeys, "in the order they were recorded").to.deep.equal(["before_the_journey", "journey_start"]);
                expect(counts.content, "journey content requests").to.be.greaterThan(0);
            });
        });
    });

    it("is asked for even when an earlier journey event reached the server by the regular sending", () => {
        var counts = { content: 0 };
        var failedOnce = false;
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                debug: true,
                fail_timeout: 1,
                behavior_settings: { c: { jte: ["journey_start", "journey_next"] } },
                disable_sdk_behavior_settings_updates: true,
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "queue") {
                        counts.content++;
                        return { status: 200, responseText: "{}" };
                    }
                    if (req.params && req.params.events && req.params.events.indexOf("journey_start") !== -1 && !failedOnce) {
                        failedOnce = true;
                        return { status: 500, responseText: "{\"result\":\"Error\"}" };
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            cy.wait(1000).then(() => {
                // the first journey event fails to reach the server, the regular sending delivers it later
                Countly.add_event({ key: "journey_start" });
                cy.wait(4000).then(() => {
                    expect(Countly._internals.getLocalQueues().requestQ.length, "the failed request was delivered later").to.equal(0);
                    var before = counts.content;
                    // another listed key, so the gap after the first trigger does not hold this one back
                    Countly.add_event({ key: "journey_next" });
                    cy.wait(2500).then(() => {
                        expect(counts.content - before, "journey content requests").to.be.greaterThan(0);
                    });
                });
            });
        });
    });
});

describe("Waiting for the content page", () => {
    afterEach(() => {
        document.querySelectorAll("#cly-content-iframe").forEach((frame) => frame.remove());
    });

    it("keeps the content hidden until its page has loaded", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", (req) => {
            req.reply({ delay: 3000, statusCode: 200, headers: { "content-type": "text/html" }, body: "<html><body>content</body></html>" });
        });
        hp.haltAndClearStorage(() => {
            initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "the content is added").then(() => {
                expect(contentFrame().style.visibility, "while its page loads").to.equal("hidden");
            });
            cy.window({ timeout: hp.lWait }).should(() => {
                expect(contentFrame().style.visibility, "once its page has loaded").to.equal("");
            });
        });
    });

    it("closes content whose page has not loaded within 60 seconds", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", (req) => {
            req.reply({ delay: 120000, statusCode: 200, headers: { "content-type": "text/html" }, body: "<html><body>late</body></html>" });
        });
        // the 60 second limit is shortened to 1 second for the test
        const setTimeoutBefore = window.setTimeout;
        cy.stub(window, "setTimeout").callsFake((callback, delay, ...rest) => setTimeoutBefore(callback, delay === 60000 ? 1000 : delay, ...rest));
        hp.haltAndClearStorage(() => {
            initWithContent(() => true);
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!contentFrame(), "the content is added");
            cy.wait(2000).then(() => {
                expect(contentFrame(), "the content of the page that did not load").to.equal(null);
            });
        });
    });
});

describe("Placing the content", () => {
    var placedAnswer = JSON.stringify({ html: "https://your.domain.count.ly/_external/content?id=1", geo: { l: { x: 30, y: 40, w: 100, h: 100 }, p: { x: 30, y: 40, w: 100, h: 100 } } });

    it("places the content on the screen where the server says, also on a page that is scrolled down", () => {
        cy.visit("./cypress/fixtures/content_scrolled.html");
        cy.window().then((win) => {
            win.scrollTo(0, 2000);
            win.Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode_eq: true,
                fake_request_handler: (req) => ({ status: 200, responseText: req.params && req.params.method === "queue" ? placedAnswer : "{\"result\":\"Success\"}" })
            });
            win.Countly.content.enterContentZone();
        });
        cy.window({ timeout: hp.lWait }).should((win) => {
            var frame = win.document.getElementById("cly-content-iframe");
            expect(frame, "content is shown").to.exist;
            expect(win.scrollY, "the page stays scrolled down").to.equal(2000);
            var box = frame.getBoundingClientRect();
            expect(box.top, "distance from the top of the screen").to.equal(40);
            expect(box.left, "distance from the left of the screen").to.equal(30);
        });
    });

    // the content page answers a new window size with a new place, as the server's page does. It can begin to listen only after
    // it has loaded, and then it says so
    var answers = "window.onmessage = (e) => e.data.type === 'resize' && parent.postMessage({ resize_me: { l: { x: e.data.width / 2, y: 6, w: 100, h: 100 }, p: { x: e.data.width / 2, y: 6, w: 100, h: 100 } } }, '*');";
    [["has loaded", answers], ["listens, a moment after it has loaded", "setTimeout(() => { " + answers + " parent.postMessage({ type: 'content:ready' }, '*'); }, 400);"]].forEach(([when, script]) => {
        it("places the content for the size that the window has once the content page " + when, () => {
            cy.intercept("https://your.domain.count.ly/_external/content*", { headers: { "content-type": "text/html" }, body: "<script>" + script + "</script>" });
            openPageWithContent();
            cy.window({ timeout: hp.lWait }).should((win) => {
                var frame = win.document.getElementById("cly-content-iframe");
                expect(frame, "content is shown").to.exist;
                // the width beside the scrollbar, which some browsers lay over the page
                expect(frame.style.left, "the place for this window").to.equal(win.document.documentElement.clientWidth / 2 + "px");
            });
        });
    });
});

/**
 * Opens a page that enters the content zone, on a server that always has content
 * @param {String} [policy] - the content security policy of the page
 * @param {Number} [wait] - how long after the page has loaded the SDK starts, in ms
 */
function openPageWithContent(policy, wait) {
    cy.visit("./cypress/fixtures/content_scrolled.html");
    cy.wait(wait || 0);
    cy.window().then((win) => {
        if (policy) {
            var meta = win.document.createElement("meta");
            meta.httpEquiv = "Content-Security-Policy";
            meta.content = policy;
            win.document.head.appendChild(meta);
        }
        win.contentRequests = 0;
        win.logs = [];
        win.Countly.init({
            manual_session_control: true,
            app_key: "TEST_APP_KEY",
            url: "https://your.domain.count.ly",
            test_mode_eq: true,
            debug: true,
            log_listener: (line) => win.logs.push(line),
            fake_request_handler: (req) => {
                if (req.params && req.params.method === "queue") {
                    win.contentRequests++;
                    return { status: 200, responseText: contentAnswer };
                }
                return { status: 200, responseText: "{\"result\":\"Success\"}" };
            }
        });
        win.Countly.content.enterContentZone();
    });
}

describe("The page around the content", () => {
    it("keeps the content when the router of the site replaces the body of the page", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", { headers: { "content-type": "text/html" }, body: "<p>content</p>" });
        openPageWithContent("", 1200);
        cy.window({ timeout: hp.lWait }).should((win) => {
            var frame = win.document.getElementById("cly-content-iframe");
            expect(frame, "content is shown").to.exist;
            expect(frame.style.visibility).to.equal("");
        }).then((win) => {
            var frame = win.document.getElementById("cly-content-iframe");
            var body = win.document.createElement("body");
            body.innerHTML = "<h1>the next page</h1>";
            win.document.documentElement.replaceChild(body, win.document.body);
            expect(win.document.getElementById("cly-content-iframe"), "the content after the change").to.equal(frame);
            expect(frame.getBoundingClientRect().width, "its width on the screen").to.equal(100);
        });
    });

    it("puts the content in the body while the page still loads, and moves it beside the body afterwards without a reload", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", { headers: { "content-type": "text/html" }, body: "<script>parent.postMessage('loaded', '*');</script><p>content</p>" });
        openPageWithContent();
        cy.window().then((win) => {
            win.contentLoads = 0;
            win.addEventListener("message", (e) => {
                win.contentLoads += e.data === "loaded" ? 1 : 0;
            });
            // a framework can have to take over the whole document while the page loads
            Object.defineProperty(win.document, "readyState", { value: "interactive" });
        });
        cy.window({ timeout: hp.lWait }).should((win) => {
            var frame = win.document.getElementById("cly-content-iframe");
            expect(frame, "content is shown").to.exist;
            expect(frame.parentNode, "its place in the page").to.equal(win.document.body);
            expect(win.contentLoads).to.equal(1);
        }).then((win) => win.dispatchEvent(new win.Event("load")));
        cy.wait(1500);
        cy.window().then((win) => {
            var canMove = "moveBefore" in win.Element.prototype;
            expect(win.document.getElementById("cly-content-iframe").parentNode, "its place after the page has loaded").to.equal(canMove ? win.document.documentElement : win.document.body);
            expect(win.contentLoads, "loads of the content").to.equal(1);
        });
    });

    it("puts content that opens right after the page has loaded in the body first too, as a framework can still take the page over", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", { headers: { "content-type": "text/html" }, body: "<p>content</p>" });
        // for this test, the page has always loaded a moment ago
        cy.on("window:load", (win) => cy.stub(win.performance, "getEntriesByType").callsFake(() => [{ loadEventEnd: win.performance.now() - 100 }]));
        openPageWithContent();
        cy.window({ timeout: hp.lWait }).should((win) => {
            var frame = win.document.getElementById("cly-content-iframe");
            expect(frame, "content is shown").to.exist;
            expect(frame.parentNode, "its place in the page").to.equal(win.document.body);
        });
        cy.wait(1500);
        cy.window().then((win) => {
            var canMove = "moveBefore" in win.Element.prototype;
            expect(win.document.getElementById("cly-content-iframe").parentNode, "its place a moment later").to.equal(canMove ? win.document.documentElement : win.document.body);
        });
    });

    it("closes content that the content security policy of the page blocks, and asks for none again in that page load", () => {
        openPageWithContent("frame-src 'self'");
        cy.window({ timeout: hp.lWait }).should((win) => {
            expect(win.contentRequests, "content requests").to.equal(1);
            expect(win.document.getElementById("cly-content-iframe"), "the error box of the browser").to.equal(null);
            expect(win.logs.filter((line) => line.indexOf("frame-src") !== -1), "the line that tells what to do").to.have.length(1);
        }).then((win) => win.Countly.content.refreshContentZone());
        cy.wait(2500).then(() => cy.window().then((win) => expect(win.contentRequests, "content requests after a refresh").to.equal(1)));
    });

    it("keeps the content when the policy blocks something else", () => {
        cy.intercept("https://your.domain.count.ly/_external/content*", { headers: { "content-type": "text/html" }, body: "<p>content</p>" });
        openPageWithContent("frame-src https://your.domain.count.ly");
        cy.window({ timeout: hp.lWait }).should((win) => expect(win.document.getElementById("cly-content-iframe"), "content is shown").to.exist).then((win) => {
            var other = win.document.createElement("iframe");
            other.src = "https://other.example.com/";
            win.document.body.appendChild(other);
        });
        cy.wait(500);
        cy.window().then((win) => expect(win.document.getElementById("cly-content-iframe"), "the content stays").to.exist);
    });
});
