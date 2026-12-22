/* eslint-disable require-jsdoc */
import { Guides, guidePageOf, sameGuidePage, pageMatchesScreen } from "../../modules/Guides.js";

// Copied unchanged from the server, which runs the same files in its own tests, so that the two sides agree. Copy them
// again when the server changes them.
var pageRules = require("../fixtures/guides_page_rules.json");
var sdkAnswers = require("../fixtures/guides_sdk_answers.json");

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

// opens the test page with what the server answers; records the listeners the page adds
function open(test, path) {
    return cy.visit(fixture + (path || ""), {
        onBeforeLoad(win) {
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
    return win.guidesRun.requests.filter((r) => r.url.indexOf("/o/sdk/guides") !== -1);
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
