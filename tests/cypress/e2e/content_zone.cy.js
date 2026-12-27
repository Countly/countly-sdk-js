/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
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
        cy.visit("./tests/cypress/fixtures/content_scrolled.html");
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
});
