/* eslint-disable require-jsdoc */
import { Guides, guidePageOf, sameGuidePage, pageMatchesScreen } from "../../modules/Guides.js";

// Copied unchanged from the server, which runs the same files in its own tests, so that the two sides agree. Copy them
// again when the server changes them.
var pageRules = require("../fixtures/guides_page_rules.json");
var sdkAnswers = require("../fixtures/guides_sdk_answers.json");
// what the guide embed sends the SDK
var bridgeMessages = require("../fixtures/guides_bridge_messages.json");

const fixture = "./cypress/fixtures/in_app_guides.html";
const GUIDE_ID = sdkAnswers.ids.guide;
const PAGE_EVENTS = ["popstate", "hashchange", "cly_locationchange"];

// a guide of the list answer, with the trigger and status a test needs, in the shape of the contract's "list-new" sample;
// its Step names no page, so it can start wherever the visitor is
function guide(id, trigger, extra) {
    var base = JSON.parse(JSON.stringify(sdkAnswers.answers["list-new"].body.guides[0]));
    base.id = id;
    base.trigger = trigger;
    delete base.step.page;
    return Object.assign(base, extra || {});
}

// opens the test page with what the server answers; records the listeners the page adds. before(win) runs before the
// page does
function open(test, path, before) {
    return cy.visit(fixture + (path || ""), {
        onBeforeLoad(win) {
            if (before) {
                before(win);
            }
            win.guidesTest = test;
            win.addedListeners = [];
            var rawPushState = win.history.pushState;
            win.rawPushState = (path) => rawPushState.call(win.history, {}, "", path);
            var add = win.addEventListener;
            win.addEventListener = function (type) {
                win.addedListeners.push(type);
                return add.apply(this, arguments);
            };
        }
    });
}

function guideRequests(win) {
    // the list requests only, not the guide calls (/o/sdk/guides/claim and the others)
    return win.guidesRun.requests.filter((r) => /\/o\/sdk\/guides$/.test(r.url));
}

// the log lines of guides that became due, without the "[Countly] " prefix
function dueLogs(win) {
    return win.guidesRun.logs.filter((m) => m.indexOf("guides, The guide [") !== -1 && m.indexOf("] is due") !== -1).map((m) => m.slice(m.indexOf("guides, ")));
}

function waitForList(count) {
    return cy.window().should((win) => {
        expect(guideRequests(win).length).to.be.at.least(count || 1);
        expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has") !== -1)).to.equal(true);
    });
}

const switchOn = { c: { eg: true } };

// opens the page on a first visit with real requests, as the page's own request handler answers at once: the behavior
// settings answer comes half a second after init
function openWithLateSettings(settings, config) {
    cy.intercept("POST", "https://your.domain.count.ly/**", { body: { result: "Success" } });
    cy.intercept("POST", "https://your.domain.count.ly/o/sdk/guides", { body: { guides: settings.guides || [] } });
    cy.intercept("POST", "https://your.domain.count.ly/o/sdk", { delay: 500, body: settings });
    return open({ config: Object.assign({ fake_request_handler: undefined }, config || {}) });
}

describe("In-App Guides: the page rule", () => {
    it("gives the page the server gives for every URL of the contract", () => {
        expect(pageRules.pageOf.length).to.equal(41);
        pageRules.pageOf.forEach((c) => {
            expect(guidePageOf(c.url), JSON.stringify(c.url) + ": " + c.why).to.equal(c.page);
        });
    });
    it("tells the same page apart as the server does, both ways, for every pair of the contract", () => {
        expect(pageRules.samePage.length).to.equal(15);
        pageRules.samePage.forEach((c) => {
            expect(sameGuidePage(c.a, c.b), c.a + " / " + c.b + ": " + c.why).to.equal(c.same);
            expect(sameGuidePage(c.b, c.a), c.b + " / " + c.a + ": " + c.why).to.equal(c.same);
        });
    });
    it("matches a screen trigger by is, starts with and contains", () => {
        var cases = [
            ["https://x.com/pricing/?a=1", "/Pricing", undefined, true],
            ["https://x.com/pricing", "/pricing", "is", true],
            ["https://x.com/pricing/plans", "/pricing", "is", false],
            ["https://x.com/docs/intro", "/docs", "starts-with", true],
            ["https://x.com/docs/intro", "/Docs/", "starts-with", true],
            ["https://x.com/blog/docs", "/docs", "starts-with", false],
            ["https://x.com/app/#/settings/billing", "#/settings", "starts-with", true],
            ["https://x.com/app/#/settings/billing", "/app", "starts-with", false],
            ["https://x.com/shop/checkout?step=2", "checkout", "contains", true],
            ["https://x.com/shop/cart?next=checkout", "checkout", "contains", false],
            ["https://x.com/app/#/users/42", "users", "contains", true],
            ["https://x.com/pricing", "", "is", false],
            ["https://x.com/pricing", "/pricing", "unknown", false],
        ];
        cases.forEach((c) => {
            expect(pageMatchesScreen(c[0], c[1], c[2]), c.join(" | ")).to.equal(c[3]);
        });
    });
});

describe("In-App Guides: the Guides switch", () => {
    it("sends no guide request and adds no listener when the behavior settings have no Guides switch", () => {
        open({ settings: { c: {} }, guides: sdkAnswers.answers["list-new"].body });
        cy.window().should((win) => {
            expect(win.guidesRun.requests.some((r) => r.params && r.params.method === "sc")).to.equal(true);
        });
        cy.wait(1500);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
            PAGE_EVENTS.forEach((type) => expect(win.addedListeners, type).not.to.include(type));
            expect(win.history.__clyWatched).to.equal(undefined);
            win.history.pushState({}, "", "/pricing");
            win.Countly.add_event({ key: "signup" });
            win.Countly.content.startGuide(GUIDE_ID);
        });
        cy.wait(500);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
            expect(dueLogs(win)).to.have.length(0);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off, not starting the guide") !== -1)).to.equal(true);
        });
    });
    it("sends no guide request and adds no listener when the Guides switch is off", () => {
        open({ settings: { c: { eg: false } }, guides: sdkAnswers.answers["list-new"].body, config: { behavior_settings: { c: { eg: false } } } });
        cy.wait(1500);
        cy.window().then((win) => {
            expect(win.guidesRun.requests.some((r) => r.params && r.params.method === "sc")).to.equal(true);
            expect(guideRequests(win)).to.have.length(0);
            PAGE_EVENTS.forEach((type) => expect(win.addedListeners, type).not.to.include(type));
            expect(win.history.__clyWatched).to.equal(undefined);
        });
    });
    it("asks for the guide list when the server's answer turns the switch on, with the app key, device ID and SDK", () => {
        open({ settings: switchOn, guides: sdkAnswers.answers["list-switch-off"].body });
        waitForList();
        cy.window().then((win) => {
            var params = guideRequests(win)[0].params;
            expect(guideRequests(win)[0].url).to.equal("https://your.domain.count.ly/o/sdk/guides");
            expect(params.app_key).to.equal("GUIDES_APP_KEY");
            expect(params.device_id).to.equal("guides-device-1");
            expect(params.sdk_name).to.be.a("string").and.not.equal("");
            expect(params.sdk_version).to.be.a("string").and.not.equal("");
            PAGE_EVENTS.forEach((type) => expect(win.addedListeners, type).to.include(type));
        });
    });
    it("stops and removes its listeners when a later answer turns the switch off", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-screen", { type: "screen", screen: "/later" })] } });
        waitForList();
        cy.window().then((win) => {
            // a device ID change makes the SDK ask for the behavior settings again; this time the switch is off
            win.guidesTest.settings = { c: { eg: false } };
            win.Countly.change_id("guides-device-2", false);
        });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off: the Guides switch of the behavior settings is off") !== -1)).to.equal(true);
        });
        cy.window().then((win) => {
            win.history.pushState({}, "", "/later");
            win.location.hash = "#/later";
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(dueLogs(win)).to.have.length(0);
            expect(win.guidesRun.logs.filter((m) => m.indexOf("guides, The page changed") !== -1)).to.have.length(0);
        });
    });
    it("waits for the content consent when consent is required", () => {
        open({ settings: switchOn, guides: { guides: [] }, config: { require_consent: true } });
        cy.wait(1500);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
            win.Countly.add_consent("content");
        });
        waitForList();
        cy.window().then((win) => {
            win.Countly.remove_consent("content");
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off: the content consent is not given") !== -1)).to.equal(true);
        });
    });
    it("starts no guide on a first visit whose behavior settings require consent, until the content consent is given", () => {
        openWithLateSettings({ v: 2, t: 1, c: { eg: true, cr: true }, guides: [guide("g-start", { type: "app-start" })] });
        cy.wait(1000);
        cy.window().then((win) => {
            expect(win.Countly.check_consent("content")).to.equal(false);
            expect(dueLogs(win)).to.have.length(0);
            win.Countly.add_consent("content");
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start] is due, trigger [app-start]"]);
        });
    });
    it("starts the guides on a first visit whose behavior settings lift the consent requirement", () => {
        openWithLateSettings({ v: 2, t: 1, c: { eg: true, cr: false }, guides: [guide("g-start", { type: "app-start" })] }, { require_consent: true });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start] is due, trigger [app-start]"]);
        });
    });
    it("starts the guides asked for in the same moment as the content consent is given", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-manual", { type: "manual" })] }, config: { require_consent: true } });
        cy.wait(300);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
            win.Countly.add_consent(["events", "content"]);
            win.Countly.content.startGuide("g-manual");
            win.Countly.add_event({ key: "signup" });
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-manual] is due, trigger [manual]", "guides, The guide [g-event] is due, trigger [event]"]);
        });
    });
    it("stops when the visitor opts out, and starts again when they opt in", () => {
        open({ settings: switchOn, guides: { guides: [] } });
        waitForList();
        cy.window().then((win) => {
            win.Countly.opt_out();
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off: this visitor is not tracked") !== -1)).to.equal(true);
            win.Countly.opt_in();
        });
        waitForList(2);
    });
    [
        ["language", (win) => Object.defineProperty(win.navigator, "language", { value: "", configurable: true }), "la", "resolution"],
        ["screen size", (win) => {
            ["width", "height"].forEach((name) => Object.defineProperty(win.screen, name, { value: 0, configurable: true }));
            ["innerWidth", "innerHeight"].forEach((name) => Object.defineProperty(win, name, { value: 0, configurable: true }));
        }, "resolution", "la"],
    ].forEach(([what, hide, missing, sent]) => {
        it("starts in a browser that gives no " + what + ", and leaves it out of the requests", () => {
            open({ settings: switchOn, guides: { guides: [] } }, "", hide);
            waitForList();
            cy.window().then((win) => {
                expect(win.guidesRun.logs.some((m) => m.indexOf("initialize, Countly initialized") !== -1)).to.equal(true);
                var settings = win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc")[0];
                [settings.params, guideRequests(win)[0].params].forEach((params) => {
                    expect(params).to.not.have.property(missing);
                    expect(params).to.have.property(sent);
                });
            });
        });
    });
    it("ignores a guide list answer that has no list", () => {
        open({ settings: switchOn, guides: { result: "Error" } });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list answer has no list of guides") !== -1)).to.equal(true);
        });
    });
});

describe("In-App Guides: triggers", () => {
    it("starts an app start guide with the first list of the page load", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-start", { type: "app-start" }), guide("g-event", { type: "event", eventKey: "signup" })] } });
        waitForList();
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start] is due, trigger [app-start]"]);
        });
    });
    it("starts a guide when the site records the custom event of its trigger, and not for other events", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-event", { type: "event", eventKey: "signup" })] } });
        waitForList();
        cy.window().then((win) => {
            win.Countly.add_event({ key: "Signup" });
            win.Countly.add_event({ key: "[CLY]_signup" });
            expect(dueLogs(win)).to.have.length(0);
            win.Countly.add_event({ key: "signup", count: 1 });
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-event] is due, trigger [event]"]);
        });
    });
    it("starts a guide with a manual trigger from content.startGuide, also when called before the list arrives", () => {
        var list = { guides: [guide("g-manual", { type: "manual" }), guide("g-start-later", { type: "manual" }), guide("g-screen", { type: "screen", screen: "/nowhere" })] };
        open({ settings: switchOn, guides: list, config: { behavior_settings: switchOn } });
        cy.window().then((win) => {
            // init has run, the list answer has not been read yet
            win.Countly.content.startGuide("g-start-later");
        });
        waitForList();
        cy.window().then((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start-later] is due, trigger [manual]"]);
            win.Countly.content.startGuide("g-screen");
            win.Countly.content.startGuide("unknown");
            win.Countly.content.startGuide("");
            expect(dueLogs(win)).to.have.length(1);
            win.Countly.content.startGuide("g-manual");
            expect(dueLogs(win)).to.have.length(2);
            expect(dueLogs(win)[1]).to.equal("guides, The guide [g-manual] is due, trigger [manual]");
        });
    });
    it("starts, on a first visit, the guides asked for before the behavior settings arrived", () => {
        openWithLateSettings({ v: 2, t: 1, c: { eg: true }, guides: [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-manual", { type: "manual" })] });
        cy.window().then((win) => {
            win.Countly.add_event({ key: "signup" });
            win.Countly.content.startGuide("g-manual");
            expect(dueLogs(win)).to.have.length(0);
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-manual] is due, trigger [manual]", "guides, The guide [g-event] is due, trigger [event]"]);
        });
        cy.window().then((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("content.startGuide, Starting the guide:[g-manual]") !== -1)).to.equal(true);
        });
    });
    it("starts nothing asked for before the behavior settings arrived when they leave the Guides switch off", () => {
        openWithLateSettings({ v: 2, t: 1, c: {} });
        cy.window().then((win) => {
            win.Countly.content.startGuide("g-manual");
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off, not starting the guide:[g-manual]") !== -1)).to.equal(false);
        });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Guides are off, not starting the guide:[g-manual]") !== -1)).to.equal(true);
            expect(dueLogs(win)).to.have.length(0);
        });
    });
    [
        ["the event blacklist", { eb: ["blocked"] }, 1],
        ["the event whitelist", { ew: ["signup"] }, 1],
        ["tracking off", { tracking: false }, 0],
    ].forEach(([name, settings, started]) => {
        it("starts no guide for an event that is not recorded because of " + name, () => {
            open({ settings: { c: Object.assign({ eg: true }, settings) }, guides: { guides: [guide("g-blocked", { type: "event", eventKey: "blocked" }), guide("g-event", { type: "event", eventKey: "signup" })] } });
            waitForList();
            cy.window().then((win) => {
                win.Countly.add_event({ key: "blocked" });
                expect(dueLogs(win)).to.have.length(0);
                win.Countly.add_event({ key: "signup" });
                expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-event] is due, trigger [event]"].slice(0, started));
            });
        });
    });
    it("forgets what the previous user asked for before the guide list when the user changes", () => {
        openWithLateSettings({ v: 2, t: 1, c: { eg: true }, guides: [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-manual", { type: "manual" }), guide("g-login", { type: "event", eventKey: "login" })] });
        cy.window().then((win) => {
            win.Countly.add_event({ key: "signup" });
            win.Countly.content.startGuide("g-manual");
            win.Countly.change_id("guides-device-2", false);
            win.Countly.add_event({ key: "login" });
        });
        cy.window().should((win) => expect(dueLogs(win)).to.have.length.at.least(1));
        cy.wait(300);
        cy.window().then((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-login] is due, trigger [event]"]);
        });
    });
    [false, true].forEach((required) => {
        it("starts a guide for the next user that the previous one saw in this page load, with require_consent " + required, () => {
            open({ settings: switchOn, guides: { guides: [guide("g-event", { type: "event", eventKey: "signup" })] }, config: { require_consent: required, consents: ["events", "content"] } });
            waitForList();
            cy.window().then((win) => {
                win.Countly.add_event({ key: "signup" });
                expect(dueLogs(win)).to.have.length(1);
                win.Countly.change_id("guides-device-2", false);
                win.Countly.add_consent(["events", "content"]);
            });
            waitForList(2);
            cy.window().then((win) => {
                win.Countly.add_event({ key: "signup" });
                expect(dueLogs(win)).to.have.length(2);
            });
        });
    });
    it("starts nothing in offline mode, and what was asked for there once it ends", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-manual", { type: "manual" })] } });
        waitForList();
        cy.window().then((win) => {
            win.Countly.enable_offline_mode();
            win.Countly.add_event({ key: "signup" });
            win.Countly.content.startGuide("g-manual");
            expect(dueLogs(win)).to.have.length(0);
            win.Countly.disable_offline_mode("guides-device-2");
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-manual] is due, trigger [manual]", "guides, The guide [g-event] is due, trigger [event]"]);
        });
    });
    [
        ["app-start", { type: "app-start" }, () => {}],
        ["event", { type: "event", eventKey: "signup" }, (win) => win.Countly.add_event({ key: "signup" })],
        ["manual", { type: "manual" }, (win) => win.Countly.content.startGuide("g-pricing")],
        ["screen", { type: "screen", screen: "/home" }, (win) => win.history.pushState({}, "", "/home")],
    ].forEach(([name, trigger, act]) => {
        it("starts a guide with the trigger " + name + " on the page of its first Step only, and once", () => {
            var pricing = { step: { index: 0, id: "s1", content: { id: "c" }, page: "/pricing" } };
            open({ settings: switchOn, guides: { guides: [guide("g-pricing", trigger, pricing)] } });
            waitForList();
            cy.window().then(act);
            cy.window().should((win) => {
                expect(dueLogs(win)).to.have.length(0);
                expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [g-pricing] waits for the page of its first Step:[/pricing]") !== -1)).to.equal(true);
            });
            cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
            cy.window().should((win) => {
                expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-pricing] is due, trigger [" + name + "]"]);
            });
            cy.window().then((win) => {
                win.history.pushState({}, "", "/checkout");
                win.history.pushState({}, "", "/pricing");
            });
            cy.wait(200);
            cy.window().then((win) => expect(dueLogs(win)).to.have.length(1));
        });
    });
    it("resumes a guide in progress at its Step when the visitor is on the Step's page, without its trigger", () => {
        open({ settings: switchOn, guides: sdkAnswers.answers["list-in-progress"].body });
        waitForList();
        cy.window().then((win) => {
            expect(dueLogs(win)).to.have.length(0);
            win.history.pushState({}, "", "/Checkout/?from=cart");
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [" + GUIDE_ID + "] is due, resuming at Step [1]"]);
        });
    });
    it("starts the contract's new guide on its trigger page, and only once per page load", () => {
        open({ settings: switchOn, guides: sdkAnswers.answers["list-new"].body });
        waitForList();
        cy.window().then((win) => {
            win.history.pushState({}, "", "/pricing");
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [" + GUIDE_ID + "] is due, trigger [screen]"]);
        });
        cy.window().then((win) => {
            win.history.pushState({}, "", "/checkout");
            win.history.pushState({}, "", "/pricing");
        });
        cy.wait(200);
        cy.window().then((win) => {
            expect(dueLogs(win)).to.have.length(1);
        });
    });
});

describe("In-App Guides: page changes in a single-page app", () => {
    it("checks the screen triggers on pushState, replaceState, back, forward and hash routes", () => {
        var list = {
            guides: [
                guide("g-pricing", { type: "screen", screen: "/pricing" }),
                guide("g-docs", { type: "screen", screen: "/docs", match: "starts-with" }),
                guide("g-billing", { type: "screen", screen: "/billing" }),
                guide("g-settings", { type: "screen", screen: "#/settings" }),
                guide("g-users", { type: "screen", screen: "users", match: "contains" }),
                guide("g-back", { type: "screen", screen: "/start" }),
            ]
        };
        open({ settings: switchOn, guides: list });
        waitForList();
        var expectDue = (ids) => cy.window().should((win) => {
            expect(dueLogs(win).map((m) => m.split("[")[1].split("]")[0])).to.deep.equal(ids);
        });
        cy.window().then((win) => {
            win.history.pushState({}, "", "/start");
        });
        expectDue(["g-back"]);
        cy.window().then((win) => win.history.pushState({}, "", "/pricing?plan=pro"));
        expectDue(["g-back", "g-pricing"]);
        cy.window().then((win) => win.history.pushState({}, "", "/docs/intro"));
        expectDue(["g-back", "g-pricing", "g-docs"]);
        cy.window().then((win) => win.history.replaceState({}, "", "/billing/"));
        expectDue(["g-back", "g-pricing", "g-docs", "g-billing"]);
        cy.window().then((win) => {
            win.location.hash = "#/settings";
        });
        expectDue(["g-back", "g-pricing", "g-docs", "g-billing", "g-settings"]);
        cy.window().then((win) => {
            win.location.hash = "#/users/42";
        });
        expectDue(["g-back", "g-pricing", "g-docs", "g-billing", "g-settings", "g-users"]);
    });
    it("notices the back and forward buttons: a popstate to a page with a trigger starts its guide", () => {
        var list = { guides: [guide("g-home", { type: "screen", screen: "/home" }), guide("g-away", { type: "screen", screen: "/away" })] };
        open({ settings: switchOn, guides: list });
        waitForList();
        cy.window().then((win) => {
            // history changes the SDK does not see, so that only the back and forward buttons can tell it of these pages
            win.rawPushState("/home");
            win.rawPushState("/away");
            win.history.back();
        });
        cy.window().should((win) => {
            expect(win.location.pathname).to.equal("/home");
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-home] is due, trigger [screen]"]);
        });
        cy.window().then((win) => win.history.forward());
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-home] is due, trigger [screen]", "guides, The guide [g-away] is due, trigger [screen]"]);
        });
    });
    it("does not count a new query string or an anchor as another page", () => {
        open({ settings: switchOn, guides: { guides: [] } }, "?a=1");
        waitForList();
        cy.window().then((win) => {
            win.history.pushState({}, "", win.location.pathname + "?a=2");
            win.location.hash = "#faq";
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(win.guidesRun.logs.filter((m) => m.indexOf("guides, The page changed") !== -1)).to.have.length(0);
        });
    });
});

describe("In-App Guides: when the SDK asks for the list", () => {
    it("takes the list from the behavior settings answer, asks no list of its own and keeps it out of the stored settings", () => {
        cy.clock();
        open({ settings: switchOn, settingsGuides: [guide("g-start", { type: "app-start" })], guides: { guides: [] } });
        cy.tick(1500);
        cy.window().then((win) => {
            var sc = win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc");
            expect(sc[0].params.gd).to.equal("tour");
            expect(guideRequests(win)).to.have.length(0);
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start] is due, trigger [app-start]"]);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Using the guide list of the behavior settings answer") !== -1)).to.equal(true);
            var stored = JSON.parse(win.localStorage.getItem("GUIDES_APP_KEY/cly_config"));
            expect(stored.c.eg).to.equal(true);
            expect(stored).to.not.have.property("guides");
        });
        // no list on a timer: the next page load's settings answer brings the next one
        cy.tick(60 * 60 * 1000);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
        });
    });
    it("reads the contract's settings answer with guides (settings-guides), sent the way the contract sends it", () => {
        var sample = sdkAnswers.answers["settings-guides"];
        open({ settings: switchOn, settingsGuides: sample.body.guides, guides: { guides: [] } });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true);
        });
        cy.window().then((win) => {
            var sc = win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc")[0];
            expect(sc.params.gd).to.equal(sample.request.body.gd);
            expect(sc.url).to.equal("https://your.domain.count.ly" + sample.request.path);
            expect(guideRequests(win)).to.have.length(0);
            win.history.pushState({}, "", sample.body.guides[0].trigger.screen);
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [" + GUIDE_ID + "] is due, trigger [screen]"]);
        });
    });
    it("asks /o/sdk/guides once when the settings answer has no guides key", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-start", { type: "app-start" })] } });
        waitForList();
        cy.wait(500);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(1);
            expect(dueLogs(win)).to.have.length(1);
        });
    });
    it("asks for guides in the settings request only with the content consent", () => {
        open({ settings: switchOn, settingsGuides: [], guides: { guides: [] }, config: { require_consent: true } });
        cy.wait(1000);
        cy.window().then((win) => {
            var sc = win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc");
            expect(sc.length).to.be.at.least(1);
            sc.forEach((r) => expect(r.params).to.not.have.property("gd"));
        });
    });
    it("ignores the guides of a settings answer while the switch is off", () => {
        open({ settings: { c: { eg: false } }, settingsGuides: [guide("g-start", { type: "app-start" })], guides: { guides: [] } });
        cy.wait(1000);
        cy.window().then((win) => {
            expect(dueLogs(win)).to.have.length(0);
            expect(guideRequests(win)).to.have.length(0);
        });
    });
    it("asks for the new user's list after a device ID change without merge, and not after a merge", () => {
        open({ settings: switchOn, guides: { guides: [] } });
        waitForList();
        cy.window().then((win) => {
            win.Countly.change_id("guides-device-merged", true);
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(1);
            win.Countly.change_id("guides-device-2", false);
        });
        cy.window().should((win) => {
            var requests = guideRequests(win);
            expect(requests).to.have.length(2);
            expect(requests[1].params.device_id).to.equal("guides-device-2");
        });
    });
    it("takes the new user's list from the settings answer after a device ID change without merge", () => {
        open({ settings: switchOn, settingsGuides: (req) => [guide("g-" + req.params.device_id, { type: "manual" })], guides: { guides: [] } });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true);
        });
        cy.window().then((win) => {
            win.Countly.change_id("guides-device-2", false);
            win.Countly.content.startGuide("g-guides-device-1");
            win.Countly.content.startGuide("g-guides-device-2");
        });
        cy.window().should((win) => {
            expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-guides-device-2] is due, trigger [manual]"]);
        });
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
        });
    });
    it("asks for no list in offline mode, and asks once offline mode ends", () => {
        open({ settings: switchOn, guides: { guides: [] }, config: { device_id: undefined, offline_mode: true, behavior_settings: switchOn } });
        cy.wait(1000);
        cy.window().then((win) => {
            expect(guideRequests(win)).to.have.length(0);
            win.Countly.disable_offline_mode("guides-device-online");
        });
        cy.window().should((win) => {
            var requests = guideRequests(win);
            expect(requests).to.have.length.at.least(1);
            expect(requests[requests.length - 1].params.device_id).to.equal("guides-device-online");
        });
    });
});

// the guides on their own, with a host whose list answers come when the test says
function fakeHost(takeGuides) {
    var host = {
        fetches: [],
        shown: [],
        logs: [],
        later: false,
        log: (level, message) => host.logs.push(message),
        fetchList: (callback) => host.fetches.push(callback),
        currentUrl: () => "https://example.com/pricing",
        mayStartLater: () => host.later,
        showGuide: (g, how) => {
            host.shown.push(g.id + (how.resume ? ":resume" : ":" + how.trigger));
            return takeGuides;
        },
        pageChanged: () => {},
    };
    return host;
}

describe("In-App Guides: the guide list and the guide on the screen", () => {
    it("starts a manual guide asked for before the list arrived, once it arrives", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        expect(host.fetches).to.have.length(1);
        guides.startManual("g-manual");
        expect(host.shown).to.have.length(0);
        host.fetches[0](false, [guide("g-manual", { type: "manual" })]);
        expect(host.shown).to.deep.equal(["g-manual:manual"]);
        guides.stop("test");
    });
    it("starts a guide for an event recorded before the list arrived, once it arrives", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        guides.eventRecorded("signup");
        guides.eventRecorded("signup");
        guides.eventRecorded("other");
        expect(host.shown).to.have.length(0);
        host.fetches[0](false, [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-never", { type: "event", eventKey: "never" })]);
        expect(host.shown).to.deep.equal(["g-event:event"]);
        guides.stop("test");
    });
    it("keeps the first 50 different events recorded before the list", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        for (var i = 0; i < 60; i++) {
            guides.eventRecorded("repeated");
        }
        for (var j = 1; j < 60; j++) {
            guides.eventRecorded("event-" + j);
        }
        host.fetches[0](false, [guide("g-kept", { type: "event", eventKey: "event-49" }), guide("g-dropped", { type: "event", eventKey: "event-50" })]);
        expect(host.shown).to.deep.equal(["g-kept:event"]);
        guides.stop("test");
    });
    it("keeps what is asked for while the guides may still start, and forgets it when they stay off", () => {
        var list = [guide("g-event", { type: "event", eventKey: "signup" }), guide("g-manual", { type: "manual" })];
        var host = fakeHost(false);
        var guides = new Guides(host);
        host.later = true;
        guides.eventRecorded("signup");
        expect(guides.startManual("g-manual")).to.equal(true);
        guides.start();
        host.fetches[0](false, list);
        expect(host.shown).to.deep.equal(["g-manual:manual", "g-event:event"]);
        guides.stop("test");

        var offHost = fakeHost(false);
        var offGuides = new Guides(offHost);
        offHost.later = true;
        offGuides.eventRecorded("signup");
        offGuides.startManual("g-manual");
        expect(offHost.logs).not.to.include("guides, Guides are off, not starting the guide:[g-manual]");
        offHost.later = false;
        offGuides.settled();
        expect(offHost.logs).to.include("guides, Guides are off, not starting the guide:[g-manual]");
        offGuides.start();
        offHost.fetches[0](false, list);
        expect(offHost.shown).to.have.length(0);
        offGuides.stop("test");
    });
    it("runs one list request at a time and asks again after it when asked meanwhile", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        guides.refresh();
        guides.refresh();
        expect(host.fetches).to.have.length(1);
        host.fetches[0](false, []);
        expect(host.fetches).to.have.length(2);
        host.fetches[1](true, []);
        expect(host.fetches).to.have.length(2);
        guides.stop("test");
    });
    it("keeps one guide on the screen at a time, and asks for the list again when it ends", () => {
        var host = fakeHost(true);
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guide("g-start", { type: "app-start" }), guide("g-event", { type: "event", eventKey: "buy" })]);
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        guides.eventRecorded("buy");
        expect(host.shown).to.have.length(1);
        guides.guideEnded("g-start");
        expect(host.fetches).to.have.length(2);
        guides.eventRecorded("buy");
        expect(host.shown).to.deep.equal(["g-start:app-start", "g-event:event"]);
        guides.stop("test");
    });
    it("resumes a run in progress before it starts a new guide, and never hands the same Step twice in a page load", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        var inProgress = guide("g-run", { type: "screen", screen: "/elsewhere" }, { status: "in-progress", step: { index: 2, id: "s3", content: { id: "c" }, page: "/Pricing/" } });
        host.fetches[0](false, [guide("g-start", { type: "app-start" }), inProgress]);
        // the host takes neither, so the app start guide gets its turn after the run in progress
        expect(host.shown).to.deep.equal(["g-run:resume", "g-start:app-start"]);
        guides.refresh();
        host.fetches[1](false, [guide("g-start", { type: "app-start" }), inProgress]);
        expect(host.shown).to.deep.equal(["g-run:resume", "g-start:app-start"]);
        guides.stop("test");
    });
    it("ignores a list answer that comes after it stopped, and the guides of the previous user after a device ID change", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        // the host forgets the previous user's guides, then asks for the new user's list
        guides.userChanged();
        expect(host.fetches).to.have.length(1);
        guides.refresh();
        expect(host.fetches).to.have.length(2);
        host.fetches[0](false, [guide("g-old", { type: "manual" })]);
        guides.startManual("g-old");
        expect(host.shown).to.have.length(0);
        guides.stop("test");
        host.fetches[1](false, [guide("g-start", { type: "app-start" })]);
        expect(host.shown).to.have.length(0);
        expect(guides.isRunning()).to.equal(false);
    });
    it("keeps a guide the host can not show yet, and offers it again on retry", () => {
        var host = fakeHost("wait");
        var guides = new Guides(host);
        guides.start();
        guides.startManual("g-manual");
        host.fetches[0](false, [guide("g-start", { type: "app-start" }), guide("g-manual", { type: "manual" })]);
        // the app start guide waits; nothing else is offered meanwhile, and the manual start stays queued
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        expect(host.logs.some((m) => m.indexOf("The guide [g-start] waits until it can show") !== -1)).to.equal(true);
        guides.retry();
        expect(host.shown).to.deep.equal(["g-start:app-start", "g-start:app-start"]);
        // the host takes it now; retry offers nothing more while it shows
        host.showGuide = (g, how) => {
            host.shown.push(g.id + ":" + how.trigger);
            return true;
        };
        guides.retry();
        expect(host.shown).to.deep.equal(["g-start:app-start", "g-start:app-start", "g-start:app-start"]);
        guides.retry();
        expect(host.shown).to.have.length(3);
        guides.stop("test");
    });
    it("shows a claimed guide that is held for its page once the visitor is there, and lets a new list decide", () => {
        var host = fakeHost(true);
        var url = "https://example.com/pricing";
        host.currentUrl = () => url;
        var guides = new Guides(host);
        var step = { index: 0, id: "s1", content: { id: "c" }, page: "/pricing" };
        guides.start();
        host.fetches[0](false, [guide("g-start", { type: "app-start" }, { step: step }), guide("g-other", { type: "manual" })]);
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        // the visitor left while the guide was claimed: other guides may start meanwhile
        url = "https://example.com/other";
        guides.hold(guides.list()[0]);
        guides.startManual("g-other");
        expect(host.shown).to.deep.equal(["g-start:app-start", "g-other:manual"]);
        url = "https://example.com/pricing";
        guides.guideEnded("g-other");
        // the list that follows gives the run as in progress
        host.fetches[1](false, [guide("g-start", { type: "app-start" }, { status: "in-progress", step: step })]);
        expect(host.shown).to.deep.equal(["g-start:app-start", "g-other:manual", "g-start:resume"]);
        guides.stop("test");
    });
    it("does not call a manual start unknown while its guide waits to show", () => {
        var host = fakeHost("wait");
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guide("g-manual", { type: "manual" })]);
        guides.startManual("g-manual");
        expect(host.shown).to.deep.equal(["g-manual:manual"]);
        expect(host.logs.some((m) => m.indexOf("guides, No guide with a manual trigger") !== -1)).to.equal(false);
        guides.startManual("g-unknown");
        expect(host.logs).to.include("guides, No guide with a manual trigger this user may start now has the ID:[g-unknown]");
        guides.stop("test");
    });
    it("takes a list from the settings answer in place of a list request on its way, only while running", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        expect(guides.listArrived([guide("g-early", { type: "app-start" })])).to.equal(false);
        guides.start();
        expect(host.fetches).to.have.length(1);
        expect(guides.listArrived([guide("g-start", { type: "app-start" })])).to.equal(true);
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        // the answer of the request that was on its way is ignored
        host.fetches[0](false, [guide("g-old", { type: "app-start" })]);
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        expect(guides.list().map((g) => g.id)).to.deep.equal(["g-start"]);
        guides.stop("test");
    });
    it("skips list entries it can not read", () => {
        var host = fakeHost(false);
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [null, { id: 5 }, { id: "no-trigger", status: "new" }, guide("g-ok", { type: "app-start" })]);
        expect(host.shown).to.deep.equal(["g-ok:app-start"]);
        guides.stop("test");
    });
});

// ---- showing a guide ----

const SERVER = "https://your.domain.count.ly";
const answers = sdkAnswers.answers;

// the contract's new guide with its embed; with a page, the guide's Step is on that page (status in-progress)
function guideWithEmbed(extra) {
    return Object.assign(JSON.parse(JSON.stringify(answers["list-new-embed"].body.guides[0])), extra || {});
}

// the same guide with a custom event as its trigger and a Step that names no page, so that it starts wherever the
// visitor is
function eventGuide(eventKey) {
    var base = guideWithEmbed({ trigger: { type: "event", eventKey: eventKey } });
    delete base.step.page;
    return base;
}

// the answers of the guide calls, from the contract's samples, unless the test gives others
function contractCalls(overrides) {
    return (action, req) => {
        if (overrides && overrides[action]) {
            return typeof overrides[action] === "function" ? overrides[action](req) : overrides[action];
        }
        if (action === "claim") {
            return answers["claim-claimed"].body;
        }
        if (action === "progress") {
            return { s1: answers["progress-next-step"].body, s2: answers["progress-next-step-no-page"].body, s3: answers["progress-completed"].body }[req.params.step];
        }
        if (action === "close") {
            return answers["close-closed"].body;
        }
        return {};
    };
}

function calls(win, action) {
    return win.guidesRun.requests.filter((r) => r.url === SERVER + "/o/sdk/guides/" + action);
}

function frame(win) {
    return win.document.getElementById("cly-content-iframe");
}

// a message the embed in the content frame sends the page
function fromEmbed(win, data, origin) {
    win.dispatchEvent(new win.MessageEvent("message", { data: data, origin: origin || SERVER, source: frame(win).contentWindow }));
}

// opens the page with the contract's new guide (trigger: the page /pricing) and goes to /pricing
function showNewGuide(test) {
    open(Object.assign({ settings: switchOn, guides: { guides: [guideWithEmbed()] }, calls: contractCalls() }, test || {}));
    waitForList();
    cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
}

function guideEvents(win) {
    return win.Countly._internals.getEventQueue().filter((e) => e.key.indexOf("[CLY]_guide_") === 0 || e.key.indexOf("[CLY]_content_") === 0);
}

describe("In-App Guides: claiming and showing a guide", () => {
    it("asks for the guide list with what the server needs for the embed", () => {
        open({ settings: switchOn, guides: { guides: [] } });
        waitForList();
        cy.window().then((win) => {
            var params = guideRequests(win)[0].params;
            var resolution = JSON.parse(params.resolution);
            expect(resolution.p.w).to.be.a("number");
            expect(resolution.l.w).to.be.a("number");
            expect(params.la).to.be.a("string").and.not.equal("");
            expect(params.cly_ws).to.equal(1);
            expect(params.cly_origin).to.equal(win.location.origin);
        });
    });
    it("claims a new guide, then shows its embed where the author placed it", () => {
        showNewGuide();
        cy.window().should((win) => {
            expect(frame(win), "the embed is shown").to.not.equal(null);
        });
        cy.window().then((win) => {
            var claims = calls(win, "claim");
            expect(claims).to.have.length(1);
            expect(claims[0].params.guide_id).to.equal(GUIDE_ID);
            expect(claims[0].params.app_key).to.equal("GUIDES_APP_KEY");
            expect(claims[0].params.device_id).to.equal("guides-device-1");
            var iframe = frame(win);
            var embed = guideWithEmbed().embed;
            var geo = win.innerWidth >= win.innerHeight ? embed.geo.l : embed.geo.p;
            expect(iframe.src.indexOf(SERVER + "/_external/content/render?id=6763a1f0c0ffee00000000c1")).to.equal(0);
            expect(iframe.src).to.contain("guideId=" + GUIDE_ID);
            expect(iframe.style.left).to.equal(geo.x + "px");
            expect(iframe.style.top).to.equal(geo.y + "px");
            expect(iframe.style.width).to.equal(geo.w + "px");
            expect(iframe.style.height).to.equal(geo.h + "px");
            expect(iframe.style.position).to.equal("fixed");
        });
    });
    it("shows nothing when the claim is refused, and does not claim it again on that page load", () => {
        showNewGuide({ calls: contractCalls({ claim: answers["claim-not-claimed"].body }) });
        cy.window().should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] was not claimed, not showing it") !== -1)).to.equal(true);
            // the list is asked for again after the guide ended
            expect(guideRequests(win).length).to.be.at.least(2);
        });
        cy.window().then((win) => {
            win.history.pushState({}, "", "/checkout");
            win.history.pushState({}, "", "/pricing");
        });
        cy.wait(500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(calls(win, "claim")).to.have.length(1);
        });
    });
    it("starts another guide after a refused claim", () => {
        var other = Object.assign(eventGuide("tour"), { id: "6763a1f0c0ffee0000000002" });
        showNewGuide({ guides: { guides: [guideWithEmbed(), other] }, calls: contractCalls({ claim: (req) => (req.params.guide_id === GUIDE_ID ? answers["claim-not-claimed"].body : answers["claim-claimed"].body) }) });
        cy.window().should((win) => expect(calls(win, "claim")).to.have.length(1));
        cy.wait(200);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            win.Countly.add_event({ key: "tour" });
        });
        cy.window().should((win) => {
            expect(calls(win, "claim").map((r) => r.params.guide_id)).to.deep.equal([GUIDE_ID, other.id]);
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("shows nothing when the claim fails, or its answer is not a claim", () => {
        showNewGuide({ calls: contractCalls({ claim: { httpStatus: 500, body: { result: "Error" } } }) });
        cy.wait(500);
        cy.window().then((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.equal(null);
        });
        showNewGuide({ calls: contractCalls({ claim: answers["error-guide-id"].body }) });
        cy.wait(500);
        cy.window().then((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.equal(null);
        });
    });
    it("resumes a run in progress on its Step's page without a claim", () => {
        var inProgress = guideWithEmbed({ status: "in-progress", step: answers["list-in-progress"].body.guides[0].step });
        open({ settings: switchOn, guides: { guides: [inProgress] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            win.history.pushState({}, "", "/checkout");
        });
        cy.window().should((win) => {
            expect(frame(win)).to.not.equal(null);
        });
        cy.window().then((win) => {
            expect(calls(win, "claim")).to.have.length(0);
        });
    });
    it("skips a guide that has no embed", () => {
        open({ settings: switchOn, guides: answers["list-new"].body, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] has no embed to show") !== -1)).to.equal(true);
        });
        cy.window().then((win) => {
            expect(calls(win, "claim")).to.have.length(0);
            expect(frame(win)).to.equal(null);
        });
    });
});

describe("In-App Guides: the page and the user while a guide is claimed", () => {
    var claims;

    // opens the page and goes to /pricing with real requests, as the page's own request handler answers at once: the
    // claim of the first user's guide is answered half a second late. The embed of a run in progress has its own address
    function claimLate() {
        claims = [];
        var list = (req) => {
            var user = new URLSearchParams(req.body).get("device_id");
            var embed = Object.assign({}, guideWithEmbed().embed, { html: SERVER + "/_external/content/render?resumed=1" });
            return user === "guides-device-1" ? [guideWithEmbed(claims.length ? { status: "in-progress", embed: embed } : {})] : [];
        };
        cy.intercept("POST", SERVER + "/**", { body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk", (req) => req.reply({ body: { v: 2, t: 1, c: { eg: true }, guides: list(req) } }));
        cy.intercept("POST", SERVER + "/o/sdk/guides", (req) => req.reply({ body: { guides: list(req) } }));
        cy.intercept("POST", SERVER + "/o/sdk/guides/claim", (req) => {
            claims.push(new URLSearchParams(req.body).get("device_id"));
            req.reply({ delay: 500, body: answers["claim-claimed"].body });
        });
        open({ config: { fake_request_handler: undefined } });
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true));
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should(() => expect(claims).to.deep.equal(["guides-device-1"]));
    }

    it("shows a guide whose claim is answered while the visitor stays", () => {
        claimLate();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("does not show it when the visitor left the Step's page meanwhile, and shows it there later without a new claim", () => {
        claimLate();
        cy.window().then((win) => win.history.pushState({}, "", "/checkout"));
        cy.wait(1000);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            win.history.pushState({}, "", "/pricing");
        });
        cy.window().should((win) => {
            expect(frame(win)).to.not.equal(null);
            // the embed of the new run, which records that the guide started
            expect(frame(win).src).to.not.contain("resumed=1");
            expect(claims).to.have.length(1);
        });
    });
    it("does not show it to the next user when the user changed meanwhile", () => {
        claimLate();
        cy.window().then((win) => win.Countly.change_id("guides-device-2", false));
        cy.wait(1000);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(claims).to.have.length(1);
        });
    });
});

describe("In-App Guides: the embed's messages (bridge contract)", () => {
    // plays the messages of a contract case from the embed of a shown guide
    function play(caseName, calls) {
        showNewGuide({ calls: calls || contractCalls() });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        return cy.window().then((win) => {
            bridgeMessages.cases[caseName].sent.forEach((message) => {
                if (frame(win)) {
                    fromEmbed(win, JSON.parse(JSON.stringify(message)));
                }
            });
            return win;
        });
    }

    it("covers every case of the contract", () => {
        expect(Object.keys(bridgeMessages.cases)).to.deep.equal(["new-run-shows", "next-same-page", "next-other-page", "finish", "press-link", "close"]);
    });
    it("new-run-shows: answers the embed's claim from its own claim and records the embed's events", () => {
        play("new-run-shows").then((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(guideEvents(win).map((e) => e.key)).to.deep.equal(["[CLY]_guide_started", "[CLY]_content_shown"]);
            expect(guideEvents(win)[1].segmentation).to.include({ guide_id: GUIDE_ID, step: 1, content_id: "6763a1f0c0ffee00000000c1" });
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("next-same-page: reports the Step done with progress, and the embed stays", () => {
        play("next-same-page");
        cy.window().should((win) => {
            var progress = calls(win, "progress");
            expect(progress).to.have.length(1);
            expect(progress[0].params).to.include({ guide_id: GUIDE_ID, step: "s1", app_key: "GUIDES_APP_KEY", device_id: "guides-device-1" });
            expect(frame(win)).to.not.equal(null);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] is now [in-progress] at Step [1]") !== -1)).to.equal(true);
        });
    });
    it("next-other-page: reports progress, takes the move, closes, then asks for the list after the progress answer", () => {
        play("next-other-page");
        cy.window().should((win) => {
            expect(calls(win, "progress")).to.have.length(1);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] continues on the page [/checkout]") !== -1)).to.equal(true);
            expect(frame(win)).to.equal(null);
            var urls = win.guidesRun.requests.map((r) => r.url);
            var progressAt = urls.lastIndexOf(SERVER + "/o/sdk/guides/progress");
            expect(urls.lastIndexOf(SERVER + "/o/sdk/guides")).to.be.greaterThan(progressAt);
        });
    });
    it("finish: reports the last Step, records Completed, and the guide ends", () => {
        play("finish");
        cy.window().should((win) => {
            expect(calls(win, "progress").map((r) => r.params.step)).to.deep.equal(["s3"]);
            expect(frame(win)).to.equal(null);
            expect(guideEvents(win).map((e) => e.key)).to.include("[CLY]_guide_completed");
            var completed = guideEvents(win).filter((e) => e.key === "[CLY]_guide_completed")[0];
            expect(completed.segmentation).to.include({ guide_id: GUIDE_ID, steps: 3, dur: 42 });
        });
    });
    it("press-link: records the events and opens the link, and the guide stays", () => {
        showNewGuide();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            cy.stub(win, "open").as("open");
            bridgeMessages.cases["press-link"].sent.forEach((message) => fromEmbed(win, JSON.parse(JSON.stringify(message))));
            expect(frame(win)).to.not.equal(null);
            expect(guideEvents(win).filter((e) => e.key === "[CLY]_guide_engaged")).to.have.length(1);
        });
        cy.get("@open").should("have.been.calledTwice").and("have.been.calledWith", "https://example.com/help", "_blank", "noopener");
    });
    it("close: reports progress and the close, records Closed, and the guide ends", () => {
        play("close");
        cy.window().should((win) => {
            expect(calls(win, "progress").map((r) => r.params.step)).to.deep.equal(["s1"]);
            var closes = calls(win, "close");
            expect(closes).to.have.length(1);
            expect(closes[0].params).to.include({ guide_id: GUIDE_ID, reason: "closed" });
            expect(frame(win)).to.equal(null);
            expect(guideEvents(win).filter((e) => e.key === "[CLY]_guide_closed")[0].segmentation).to.include({ guide_id: GUIDE_ID, step: 2, reason: "closed" });
        });
    });
    it("ignores guide messages for another guide, of an unknown kind, or from another origin", () => {
        showNewGuide();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: "6763a1f0c0ffee0000000404", step: "s1" });
            fromEmbed(win, { guide: "skip", guide_id: GUIDE_ID });
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID });
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" }, "https://evil.example.com");
            fromEmbed(win, { guide: "claim", guide_id: GUIDE_ID });
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(calls(win, "progress")).to.have.length(0);
            expect(calls(win, "close")).to.have.length(0);
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
        });
    });
});

describe("In-App Guides: guides and content take turns", () => {
    const contentAnswer = { html: SERVER + "/_external/content?id=content-1", geo: { l: { x: 1, y: 2, w: 100, h: 100 }, p: { x: 1, y: 2, w: 100, h: 100 } } };

    it("asks for no content while a guide is on the screen, and goes back to content when it ends", () => {
        showNewGuide({ content: contentAnswer });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => win.Countly.content.enterContentZone());
        // the content zone's first check comes about 4 seconds after init
        cy.wait(5000);
        cy.window().then((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("sendContentRequest, A guide is on the screen, content waits until it ends") !== -1)).to.equal(true);
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length(0);
            expect(frame(win).src).to.contain("guideId=");
            fromEmbed(win, { close: 1 });
        });
        // the content the zone asked for during the guide is asked for as soon as the guide ends
        cy.window().should((win) => {
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length.at.least(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
    });
    it("lets a guide wait while content is open, and shows it once the content closes", () => {
        open({ settings: switchOn, guides: { guides: [eventGuide("tour")] }, calls: contractCalls(), content: contentAnswer });
        waitForList();
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.window({ timeout: 10000 }).should((win) => {
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
        cy.window().then((win) => {
            win.Countly.add_event({ key: "tour" });
            expect(calls(win, "claim")).to.have.length(0);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Content is on the screen, the guide [" + GUIDE_ID + "] waits until it closes") !== -1)).to.equal(true);
            fromEmbed(win, { close: 1 });
        });
        cy.window().should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("guideId=");
        });
    });
    it("asks for no content during a guide, also on a journey trigger, and asks for it once the guide ends", () => {
        showNewGuide({ content: contentAnswer, settings: { c: { eg: true, jte: ["promo"] } } });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            win.Countly.content.enterContentZone();
            win.Countly.add_event({ key: "promo" });
        });
        cy.wait(6000);
        cy.window().then((win) => {
            // nothing reached /o/sdk/content, so no item was marked delivered and lost
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length(0);
            fromEmbed(win, { close: 1 });
        });
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide ended, asking for the content that waited") !== -1)).to.equal(true);
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length.at.least(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
    });
    it("lets a guide wait while a content request is on its way, and never holds back the content it brings", () => {
        var answerContent = false;
        open({ settings: switchOn, guides: { guides: [eventGuide("tour")] }, calls: contractCalls(), content: () => (answerContent ? contentAnswer : "no-answer"), config: { request_timeout_duration: 2 } });
        waitForList();
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.window({ timeout: 10000 }).should((win) => {
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length(1);
        });
        cy.window().then((win) => {
            win.Countly.add_event({ key: "tour" });
            expect(calls(win, "claim")).to.have.length(0);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, A content request is on its way, the guide [" + GUIDE_ID + "] waits for its answer") !== -1)).to.equal(true);
        });
        // the request never answers: the guide stops waiting after the request timeout and shows
        cy.window({ timeout: 6000 }).should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("guideId=");
        });
    });
    it("shows a guide that waited for content on its Step's page only", () => {
        open({ settings: switchOn, guides: { guides: [guideWithEmbed()] }, calls: contractCalls(), content: contentAnswer });
        waitForList();
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.window({ timeout: 10000 }).should((win) => {
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] waits until it can show") !== -1)).to.equal(true);
        });
        cy.window().then((win) => win.history.pushState({}, "", "/checkout"));
        cy.wait(100);
        cy.window().then((win) => {
            win.guidesTest.content = {};
            fromEmbed(win, { close: 1 });
            expect(calls(win, "claim")).to.have.length(0);
            expect(frame(win)).to.equal(null);
            win.history.pushState({}, "", "/pricing");
        });
        cy.window().should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("guideId=");
        });
    });
    it("lets a guide wait for every content request on its way, not only for the newest", () => {
        var requests = 0;
        open({
            settings: { c: { eg: true, jte: ["promo"] } },
            guides: { guides: [eventGuide("tour")] },
            calls: contractCalls(),
            content: () => (++requests === 1 ? "no-answer" : {}),
            config: { request_timeout_duration: 3 }
        });
        waitForList();
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.window({ timeout: 10000 }).should(() => expect(requests).to.equal(1));
        cy.window().then((win) => win.Countly.add_event({ key: "promo" }));
        cy.window().should(() => expect(requests).to.be.at.least(2));
        cy.window().then((win) => {
            win.Countly.add_event({ key: "tour" });
            expect(calls(win, "claim")).to.have.length(0);
        });
        cy.window({ timeout: 8000 }).should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("asks for content once per interval after a guide that was on the screen when the content zone started", () => {
        var contentRequests = (win) => win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue").length;
        cy.clock();
        open({ settings: { c: { eg: true, czi: 15 } }, settingsGuides: [Object.assign(eventGuide("unused"), { trigger: { type: "app-start" } })], guides: { guides: [] }, calls: contractCalls(), content: {} });
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.tick(10000);
        cy.window().then((win) => {
            expect(frame(win)).to.not.equal(null);
            expect(contentRequests(win)).to.equal(0);
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
            // the request that waited for the guide
            expect(contentRequests(win)).to.equal(1);
        });
        cy.tick(150000);
        cy.window().then((win) => {
            expect(contentRequests(win)).to.equal(11);
        });
    });
    it("keeps a guide on the screen when the site exits the content zone", () => {
        showNewGuide();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            var shown = frame(win);
            win.Countly.content.exitContentZone();
            expect(frame(win)).to.equal(shown);
            fromEmbed(win, { close: 1 });
            expect(frame(win)).to.equal(null);
        });
    });
    [
        ["the user changes", (win) => win.Countly.change_id("guides-device-2", false), {}],
        ["offline mode starts", (win) => win.Countly.enable_offline_mode(), {}],
        ["the content consent is removed", (win) => win.Countly.remove_consent("content"), { require_consent: true, consents: ["content"] }],
    ].forEach(([what, act, config]) => {
        ["new", "in-progress"].forEach((status) => {
            it("forgets a guide (" + status + ") that waited for content when " + what, () => {
                open({
                    settings: switchOn,
                    guides: (req) => ({ guides: req.params.device_id === "guides-device-1" ? [guideWithEmbed({ status: status })] : [] }),
                    calls: contractCalls(),
                    content: contentAnswer,
                    config: config
                });
                waitForList();
                cy.window().then((win) => win.Countly.content.enterContentZone());
                cy.window({ timeout: 10000 }).should((win) => {
                    expect(frame(win)).to.not.equal(null);
                    expect(frame(win).src).to.contain("content-1");
                });
                cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
                cy.window().should((win) => {
                    expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide [" + GUIDE_ID + "] waits until it can show") !== -1)).to.equal(true);
                });
                cy.window().then((win) => {
                    act(win);
                    expect(frame(win)).to.equal(null);
                });
                cy.wait(300);
                cy.window().then((win) => {
                    expect(frame(win)).to.equal(null);
                    expect(calls(win, "claim")).to.have.length(0);
                });
            });
        });
    });
    it("shows no guide of the user who left in offline mode, nor after it", () => {
        open({
            settings: switchOn,
            guides: (req) => ({ guides: req.params.device_id === "guides-device-1" ? [guideWithEmbed({ status: "in-progress" })] : [] }),
            calls: contractCalls()
        });
        waitForList();
        cy.window().then((win) => {
            win.Countly.enable_offline_mode();
            win.history.pushState({}, "", "/pricing");
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            win.Countly.disable_offline_mode("guides-device-2");
        });
        waitForList(2);
        cy.window().then((win) => expect(frame(win)).to.equal(null));
    });
    it("waits for the page's body, and blocks nothing until then", () => {
        open({ settings: switchOn, guides: { guides: [Object.assign(eventGuide("unused"), { trigger: { type: "app-start" } })] }, calls: contractCalls() }, "", (win) => {
            var body = Object.getOwnPropertyDescriptor(win.Document.prototype, "body");
            Object.defineProperty(win.document, "body", { configurable: true, get: () => (win.bodyParsed ? body.get.call(win.document) : null) });
        });
        waitForList();
        cy.wait(200);
        cy.window().then((win) => {
            expect(calls(win, "claim")).to.have.length(0);
            win.bodyParsed = true;
            win.document.dispatchEvent(new win.Event("DOMContentLoaded"));
        });
        cy.window().should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("asks for no more content while a guide waits, so that content that never answers does not hold it back", () => {
        var contentRequests = (win) => win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue").length;
        cy.clock();
        open({ settings: { c: { eg: true, czi: 15 } }, guides: { guides: [eventGuide("tour")] }, calls: contractCalls(), content: "no-answer", config: { request_timeout_duration: 20 } });
        cy.window().then((win) => win.Countly.content.enterContentZone());
        // the zone sends its first request about 8 seconds after init on this clock, and the next one 15 seconds later
        cy.tick(10000);
        cy.window().then((win) => {
            expect(contentRequests(win)).to.equal(1);
            win.Countly.add_event({ key: "tour" });
            expect(calls(win, "claim")).to.have.length(0);
        });
        cy.tick(25000);
        cy.window().then((win) => {
            expect(contentRequests(win)).to.equal(1);
            expect(calls(win, "claim")).to.have.length(1);
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("closes the guide when the content consent is removed", () => {
        showNewGuide({ config: { require_consent: true, consents: ["content"] } });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            win.Countly.remove_consent("content");
            expect(frame(win)).to.equal(null);
        });
    });
});

describe("In-App Guides: timeouts and calls sent again", () => {
    const RETRIES_KEY = "GUIDES_APP_KEY/cly_guide_retries";

    function storedRetries(win) {
        return JSON.parse(win.localStorage.getItem(RETRIES_KEY) || "null");
    }

    it("shows nothing when the claim gets no answer in 5 seconds, and asks for the list again", () => {
        showNewGuide({ calls: contractCalls({ claim: "no-answer" }) });
        cy.window().should((win) => expect(calls(win, "claim")).to.have.length(1));
        cy.wait(5500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide claim for [" + GUIDE_ID + "] got no answer in 5 seconds") !== -1)).to.equal(true);
            expect(guideRequests(win).length).to.be.at.least(2);
            // a claim is never sent again
            expect(storedRetries(win)).to.equal(null);
        });
    });
    it("keeps a progress that gets no answer or a server error, sends it on the next page load before the list, and forgets it once answered", () => {
        showNewGuide({ calls: contractCalls({ progress: { httpStatus: 503, body: { result: "Error" } } }) });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" }));
        cy.window().should((win) => {
            expect(storedRetries(win)).to.deep.equal([{ action: "progress", guide_id: GUIDE_ID, extra: { step: "s1" }, device_id: "guides-device-1" }]);
        });
        // the next page load: the server answers now, as it does for a repeated progress
        open({ keepStorage: true, settings: switchOn, settingsGuides: [], guides: { guides: [] }, calls: contractCalls({ progress: answers["progress-repeated"].body }) });
        cy.window().should((win) => {
            expect(calls(win, "progress")).to.have.length(1);
            expect(guideRequests(win)).to.have.length(1);
        });
        cy.window().then((win) => {
            var progress = win.guidesRun.requests.indexOf(calls(win, "progress")[0]);
            var list = win.guidesRun.requests.indexOf(guideRequests(win)[0]);
            expect(progress).to.be.below(list);
            expect(calls(win, "progress")[0].params.step).to.equal("s1");
            expect(storedRetries(win)).to.equal(null);
        });
    });
    it("keeps a close that gets no answer in 5 seconds, and drops a call the server refuses with a 4xx", () => {
        showNewGuide({ calls: contractCalls({ close: "no-answer" }) });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" }));
        cy.wait(5500);
        cy.window().then((win) => {
            expect(storedRetries(win)).to.deep.equal([{ action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" }]);
        });
        open({ keepStorage: true, settings: switchOn, guides: { guides: [] }, calls: contractCalls({ close: { httpStatus: 404, body: answers["error-close-not-found"].body } }) });
        cy.window().should((win) => {
            expect(calls(win, "close")).to.have.length(1);
            expect(guideRequests(win)).to.have.length(1);
            expect(storedRetries(win)).to.equal(null);
        });
    });
    it("keeps a guide away that the visitor closed while its close can not be sent, and tries again before each list", () => {
        var status = "new";
        open({
            settings: switchOn,
            guides: () => ({ guides: [guideWithEmbed({ status: status })] }),
            calls: contractCalls({
                claim: () => {
                    status = "in-progress";
                    return answers["claim-claimed"].body;
                },
                close: { httpStatus: 503, body: { result: "Error" } }
            })
        });
        waitForList();
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            var requests = win.guidesRun.requests;
            expect(calls(win, "close")).to.have.length(2);
            expect(requests.indexOf(calls(win, "close")[1])).to.be.below(requests.indexOf(guideRequests(win).slice(-1)[0]));
            expect(storedRetries(win)).to.deep.equal([{ action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" }]);
            // another page and back: the run is still in progress on the server
            win.history.pushState({}, "", "/checkout");
        });
        cy.wait(100);
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.wait(300);
        cy.window().then((win) => expect(frame(win)).to.equal(null));
    });
    it("keeps the guide away also when a later behavior settings answer lists it", () => {
        var inProgress = false;
        var run = () => [Object.assign(eventGuide("unused"), { trigger: { type: "app-start" }, status: inProgress ? "in-progress" : "new" })];
        cy.clock();
        open({
            settings: { c: { eg: true, scui: 1 } },
            settingsGuides: run,
            guides: () => ({ guides: run() }),
            calls: contractCalls({
                claim: () => {
                    inProgress = true;
                    return answers["claim-claimed"].body;
                },
                close: { httpStatus: 503, body: { result: "Error" } }
            })
        });
        cy.tick(1500);
        cy.window().then((win) => {
            expect(frame(win)).to.not.equal(null);
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.tick(100);
        cy.window().then((win) => expect(frame(win)).to.equal(null));
        cy.tick(60 * 60 * 1000);
        cy.window().then((win) => {
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc")).to.have.length(2);
            expect(frame(win)).to.equal(null);
        });
    });
    ["progress", "close"].forEach((action) => {
        it("stores a " + action + " before it is sent, so that leaving the page at once does not lose it", () => {
            var answer = "no-answer";
            var message = action === "progress" ? { guide: "progress", guide_id: GUIDE_ID, step: "s1" } : { guide: "close", guide_id: GUIDE_ID, reason: "closed" };
            var calledBack = {};
            calledBack[action] = () => answer;
            showNewGuide({ calls: contractCalls(calledBack) });
            cy.window().should((win) => expect(frame(win)).to.not.equal(null));
            cy.window().then((win) => {
                fromEmbed(win, message);
                expect(storedRetries(win).map((r) => r.action)).to.deep.equal([action]);
                // the same call, answered now
                win.localStorage.removeItem(RETRIES_KEY);
                answer = { status: "in-progress" };
                fromEmbed(win, message);
                expect(calls(win, action)).to.have.length(2);
                expect(storedRetries(win)).to.equal(null);
            });
        });
    });
    it("keeps a closed guide away also with storage none", () => {
        var status = "new";
        open({
            settings: switchOn,
            guides: () => ({ guides: [guideWithEmbed({ status: status })] }),
            calls: contractCalls({
                claim: () => {
                    status = "in-progress";
                    return answers["claim-claimed"].body;
                },
                close: { httpStatus: 503, body: { result: "Error" } }
            }),
            config: { storage: "none" }
        });
        waitForList();
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(calls(win, "close")).to.have.length(2);
            expect(frame(win)).to.equal(null);
        });
    });
    it("sends a stored call again under the new ID after a merge", () => {
        var retry = { action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" };
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => {
            win.localStorage.setItem(RETRIES_KEY, JSON.stringify([retry]));
            win.Countly.change_id("guides-device-2", true);
            expect(storedRetries(win)).to.deep.equal([Object.assign({}, retry, { device_id: "guides-device-2" })]);
        });
    });
    it("does not take a guide list that was asked for before a close was answered", () => {
        var settings = 0;
        var closed = false;
        var list = () => (closed ? [] : [Object.assign(eventGuide("unused"), { trigger: { type: "app-start" }, status: settings > 1 ? "in-progress" : "new" })]);
        cy.intercept("POST", SERVER + "/**", { body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk", (req) => {
            settings++;
            req.reply({ delay: settings > 1 ? 1500 : 0, body: { v: 2, t: 1, c: { eg: true }, guides: list() } });
        });
        cy.intercept("POST", SERVER + "/o/sdk/guides", (req) => req.reply({ body: { guides: list() } }));
        cy.intercept("POST", SERVER + "/o/sdk/guides/claim", { body: answers["claim-claimed"].body });
        cy.intercept("POST", SERVER + "/o/sdk/guides/close", (req) => {
            closed = true;
            req.reply({ body: answers["close-closed"].body });
        });
        open({ config: { fake_request_handler: undefined, test_mode: false } });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        // the settings are asked for again once the merge is sent
        cy.window().then((win) => win.Countly.change_id("guides-device-2", true));
        cy.window({ timeout: 10000 }).should(() => expect(settings).to.equal(2));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(2500);
        cy.window().then((win) => {
            expect(closed).to.equal(true);
            expect(frame(win)).to.equal(null);
        });
    });
    it("does not take the late close of the previous user for the end of the next user's guide", () => {
        var guidesOf = {};
        var list = (user) => (user === "guides-device-1" && guidesOf[user] ? [] : [
            guideWithEmbed({ status: guidesOf[user] ? "in-progress" : "new" }),
            Object.assign(eventGuide("tour"), { id: "6763a1f0c0ffee0000000002" }),
        ]);
        var claimed = [];
        var user = (req) => new URLSearchParams(req.body).get("device_id");
        cy.intercept("POST", SERVER + "/**", { body: { result: "Success" } });
        cy.intercept("POST", SERVER + "/o/sdk", (req) => req.reply({ body: { v: 2, t: 1, c: { eg: true }, guides: list(user(req)) } }));
        cy.intercept("POST", SERVER + "/o/sdk/guides", (req) => req.reply({ body: { guides: list(user(req)) } }));
        cy.intercept("POST", SERVER + "/o/sdk/guides/claim", (req) => {
            guidesOf[user(req)] = true;
            claimed.push(user(req) + " " + new URLSearchParams(req.body).get("guide_id").slice(-1));
            req.reply({ body: answers["claim-claimed"].body });
        });
        cy.intercept("POST", SERVER + "/o/sdk/guides/close", (req) => req.reply({ delay: user(req) === "guides-device-1" ? 1500 : 0, body: answers["close-closed"].body }));
        open({ config: { fake_request_handler: undefined } });
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [2] guides") !== -1)).to.equal(true));
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
            win.Countly.change_id("guides-device-2", false);
        });
        cy.window().should((win) => {
            expect(claimed).to.deep.equal(["guides-device-1 1", "guides-device-2 1"]);
            expect(frame(win)).to.not.equal(null);
        });
        cy.wait(2000);
        cy.window().then((win) => {
            fromEmbed(win, { close: 1 });
            win.Countly.add_event({ key: "tour" });
        });
        cy.window().should(() => expect(claimed).to.deep.equal(["guides-device-1 1", "guides-device-2 1", "guides-device-2 2"]));
    });
    it("keeps a stored call until it is answered, so that leaving the page does not lose it", () => {
        var retry = { action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" };
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => win.localStorage.setItem(RETRIES_KEY, JSON.stringify([retry])));
        open({ keepStorage: true, settings: switchOn, guides: { guides: [] }, calls: contractCalls({ close: "no-answer" }) });
        cy.window().should((win) => expect(calls(win, "close")).to.have.length(1));
        cy.window().then((win) => expect(storedRetries(win)).to.deep.equal([retry]));
    });
    it("gives the next user their guides when the user changes while a stored call is sent again", () => {
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => win.localStorage.setItem(RETRIES_KEY, JSON.stringify(["close", "progress"].map((action) => ({ action: action, guide_id: GUIDE_ID, extra: {}, device_id: "guides-device-1" })))));
        open({ keepStorage: true, settings: switchOn, settingsGuides: (req) => (req.params.device_id === "guides-device-2" ? [eventGuide("tour")] : []), calls: contractCalls({ close: "no-answer" }) });
        cy.window().should((win) => expect(calls(win, "close")).to.have.length(1));
        cy.window().then((win) => {
            win.Countly.change_id("guides-device-2", false);
            win.Countly.add_event({ key: "tour" });
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.wait(5500);
        cy.window().then((win) => {
            // the previous user's other call stays stored, it is not sent for the next user
            expect(calls(win, "progress")).to.have.length(0);
            expect(storedRetries(win)).to.have.length(2);
        });
    });
    it("sends the fields of every request with the guide list and each guide call", () => {
        showNewGuide();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            var sent = [guideRequests(win)[0], calls(win, "claim")[0], calls(win, "progress")[0], calls(win, "close")[0]];
            sent.forEach((request) => {
                expect(request.params, request.url).to.include.all.keys("app_key", "device_id", "sdk_name", "sdk_version", "t", "av", "timestamp", "hour", "dow", "tz");
            });
        });
    });
    it("sends again only the calls of the current device ID", () => {
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => {
            win.localStorage.setItem(RETRIES_KEY, JSON.stringify([{ action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "another-device" }]));
        });
        open({ keepStorage: true, settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => {
            expect(calls(win, "close")).to.have.length(0);
        });
    });
});
