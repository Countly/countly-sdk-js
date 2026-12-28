/* eslint-disable require-jsdoc */
import { Guides, guidePageOf, guidePageUrl, sameGuidePage, pageMatchesScreen } from "../../modules/Guides.js";

// The contract the SDK, the server and the guide's embed agree on: what page an address is, what the server answers, and
// what the embed sends. The values are copied unchanged from the server, which runs them in its own tests; only its
// explaining texts are left out. Copy them again when the server changes them.
var pageRules = require("../fixtures/guides_page_rules.json");
var sdkAnswers = require("../fixtures/guides_sdk_answers.json");
var bridgeMessages = require("../fixtures/guides_bridge_messages.json");

const fixture = "./cypress/fixtures/in_app_guides.html";
const GUIDE_ID = sdkAnswers.ids.guide;
const PAGE_EVENTS = ["popstate", "hashchange", "cly_locationchange"];

// a guide of the list answer, with the trigger and status a test needs, in the shape of the contract's "list-new" sample;
// its Step shows on any page, unless the test gives a page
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
        open({ settings: switchOn, guides: { guides: [] }, config: { require_consent: true, test_mode: false } });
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
    // the first visit: no stored settings, so the SDK does not know the Guides switch before the server's answer
    const manualList = { guides: [guide("g-manual", { type: "manual" })] };
    const manualDue = ["guides, The guide [g-manual] is due, trigger [manual]"];
    // opens the page with a server whose answers take a moment, unlike the fixture's: the settings the test gives, and the list
    function openSlow(settings, afterInit, config) {
        cy.intercept("https://your.domain.count.ly/**", (req) => {
            var path = new URL(req.url).pathname;
            var isSettings = path === "/o/sdk" && new URLSearchParams(req.body).get("method") === "sc";
            req.reply({ statusCode: 200, delay: 300, headers: { "access-control-allow-origin": "*" }, body: isSettings ? settings : path === "/o/sdk/guides" ? manualList : { result: "Success" } });
        });
        open({ config: Object.assign({ fake_request_handler: null }, config || {}), afterInit: afterInit });
    }
    function listIsHere() {
        return cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1]") !== -1)).to.equal(true));
    }
    it("starts a guide asked for with content.startGuide right after init on the first visit", () => {
        openSlow(switchOn, (Countly) => Countly.content.startGuide("g-manual"));
        listIsHere().should((win) => expect(dueLogs(win)).to.deep.equal(manualDue));
    });
    it("starts a guide asked for with content.startGuide right after the content consent is given, and not without it", () => {
        open({ settings: switchOn, guides: manualList, config: { require_consent: true }, afterInit: (Countly) => Countly.content.startGuide("g-manual") });
        cy.wait(1500);
        cy.window().then((win) => win.Countly.add_consent("content"));
        waitForList();
        cy.window().then((win) => {
            expect(dueLogs(win), "the call without the consent is not kept").to.have.length(0);
            win.Countly.remove_consent("content");
            win.Countly.add_consent("content");
            win.Countly.content.startGuide("g-manual");
        });
        cy.window().should((win) => expect(dueLogs(win)).to.deep.equal(manualDue));
    });
    it("forgets a content.startGuide call when the settings answer keeps the guides off", () => {
        var settings = { c: { eg: false } };
        openSlow(settings, (Countly) => Countly.content.startGuide("g-manual"));
        cy.wait(1500);
        cy.window().then((win) => {
            settings.c.eg = true;
            win.Countly.change_id("guides-device-2", false);
        });
        listIsHere().then((win) => expect(dueLogs(win)).to.have.length(0));
    });
    it("forgets a content.startGuide call when the content consent is taken back before the settings answer", () => {
        openSlow(switchOn, (Countly) => {
            Countly.content.startGuide("g-manual");
            Countly.remove_consent("content");
            Countly.add_consent("content");
        }, { require_consent: true, consents: ["content"] });
        listIsHere().then((win) => expect(dueLogs(win)).to.have.length(0));
    });
    it("shows the guides after the content consent is given, also when the server had it as not given until then", () => {
        // the server gives an empty list until it has the consent
        var known = (win) => win.guidesRun.requests.some((r) => r.params.consent && JSON.parse(r.params.consent).content === true);
        var win;
        open({
            settings: switchOn,
            guides: () => (known(win) ? { guides: [guide("g-start", { type: "app-start" }), guide("g-manual", { type: "manual" })] } : { guides: [] }),
            config: { require_consent: true, test_mode: false },
        });
        cy.window().then((w) => {
            win = w;
            win.Countly.add_consent("content");
        });
        cy.window({ timeout: 10000 }).should(() => expect(dueLogs(win)).to.deep.equal(["guides, The guide [g-start] is due, trigger [app-start]"]));
        cy.window().then(() => expect(guideRequests(win)).to.have.length(2));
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
        log: (level, message) => host.logs.push(message),
        fetchList: (callback) => host.fetches.push(callback),
        listTaken: () => {},
        url: "https://example.com/pricing",
        currentUrl: () => host.url,
        showGuide: (g, how) => {
            host.shown.push(g.id + (how.resume ? ":resume" : ":" + how.trigger));
            return takeGuides;
        },
        pageChanged: () => {},
        mayStartSoon: () => false,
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
    // a new guide whose first Step is on one page
    function guideOn(page, id, trigger) {
        return guide(id, trigger, { step: { index: 0, id: "s1", content: { id: "c1" }, page: page } });
    }
    function moveTo(host, guides, page) {
        host.url = "https://example.com" + page;
        window.dispatchEvent(new Event("popstate"));
        // the page is looked at once the code that changed it has run
        return cy.wait(50);
    }
    [["app-start", {}], ["event", { eventKey: "buy" }], ["manual", {}], ["screen", { screen: "/pricing" }]].forEach((c) => {
        it("starts a new guide only on the page of its first Step, trigger " + c[0], () => {
            var host = fakeHost(true);
            var guides = new Guides(host);
            guides.start();
            var list = [guideOn("/checkout", "g-checkout", Object.assign({ type: c[0] }, c[1]))];
            host.fetches[0](false, list);
            guides.eventRecorded("buy");
            guides.startManual("g-checkout");
            expect(host.shown).to.deep.equal([]);
            expect(host.logs.filter((m) => m.indexOf("The guide [g-checkout] waits until the visitor is on the page of its first Step, [/checkout]") !== -1)).to.have.length(1);
            moveTo(host, guides, "/help").then(() => {
                expect(host.shown).to.deep.equal([]);
            });
            cy.then(() => moveTo(host, guides, "/Checkout/?step=1")).then(() => {
                expect(host.shown).to.deep.equal(["g-checkout:" + c[0]]);
                guides.stop("test");
            });
        });
    });
    it("gives the next guide its turn while a new guide waits for its page", () => {
        var host = fakeHost(true);
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guideOn("/checkout", "g-checkout", { type: "app-start" }), guideOn("/pricing", "g-pricing", { type: "app-start" })]);
        expect(host.shown).to.deep.equal(["g-pricing:app-start"]);
        guides.stop("test");
    });
    it("starts a new guide back on its page when the visitor moved away while it waited for content to close", () => {
        var host = fakeHost("wait");
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guideOn("/pricing", "g-start", { type: "app-start" })]);
        expect(host.shown).to.deep.equal(["g-start:app-start"]);
        moveTo(host, guides, "/help").then(() => {
            guides.retry();
            expect(host.shown).to.have.length(1);
        });
        cy.then(() => moveTo(host, guides, "/pricing")).then(() => {
            expect(host.shown).to.deep.equal(["g-start:app-start", "g-start:app-start"]);
            guides.stop("test");
        });
    });
    it("forgets a new guide that waits for its page after a device ID change", () => {
        var host = fakeHost(true);
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guideOn("/checkout", "g-event", { type: "event", eventKey: "buy" })]);
        guides.eventRecorded("buy");
        guides.userChanged();
        guides.refresh();
        host.fetches[1](false, [guideOn("/checkout", "g-event", { type: "event", eventKey: "buy" })]);
        moveTo(host, guides, "/checkout").then(() => {
            expect(host.shown).to.deep.equal([]);
            guides.stop("test");
        });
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

// the embed says that its Step shows; until then the guide is not visible and its run counts as not seen
function embedShows(win, step) {
    fromEmbed(win, { event: [{ key: "[CLY]_content_shown", count: 1, segmentation: { content_id: "c" + (step || 1), guide_id: GUIDE_ID, step: step || 1 } }] });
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

describe("In-App Guides: the embed's messages (bridge contract)", () => {
    // plays the messages of a contract case from the embed of a shown guide
    function play(caseName, extra) {
        showNewGuide(extra);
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
        var went = [];
        play("next-other-page", { calls: contractCalls({ progress: answers["progress-next-step"].body }), config: { guide_navigation_callback: (page) => {
            went.push(page);
        } } });
        cy.window().should((win) => {
            expect(calls(win, "progress")).to.have.length(1);
            expect(went).to.deep.equal(["/checkout"]);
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
        open({ settings: switchOn, guides: { guides: [guideWithEmbed({ trigger: { type: "event", eventKey: "tour" }, step: { index: 0, id: "s1", content: { id: "c1" } } })] }, calls: contractCalls(), content: contentAnswer });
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
            expect(win.guidesRun.logs.some((m) => m.indexOf("asking for the content that waited") !== -1)).to.equal(true);
            expect(win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue")).to.have.length.at.least(1);
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
    });
    it("lets a guide wait while a content request is on its way, and never holds back the content it brings", () => {
        var answerContent = false;
        open({ settings: switchOn, guides: { guides: [guideWithEmbed({ trigger: { type: "event", eventKey: "tour" }, step: { index: 0, id: "s1", content: { id: "c1" } } })] }, calls: contractCalls(), content: () => (answerContent ? contentAnswer : "no-answer"), config: { request_timeout_duration: 2 } });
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
    it("closes the guide when the content consent is removed", () => {
        showNewGuide({ config: { require_consent: true, consents: ["content"] } });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            win.Countly.remove_consent("content");
            expect(frame(win)).to.equal(null);
        });
    });
    it("shows nothing when the content consent is removed while the guide is claimed", () => {
        showNewGuide({ calls: contractCalls({ claim: "no-answer" }), config: { require_consent: true, consents: ["content"] } });
        cy.window().should((win) => expect(calls(win, "claim")).to.have.length(1));
        cy.window().then((win) => win.Countly.remove_consent("content"));
        cy.wait(5500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(guideRequests(win), "no list without the consent").to.have.length(1);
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

describe("In-App Guides: moving through the Steps", () => {
    const HERE = "/cypress/fixtures/in_app_guides.html";
    const RETRIES_KEY = "GUIDES_APP_KEY/cly_guide_retries";
    const contentAnswer = { html: SERVER + "/_external/content?id=content-1", geo: { l: { x: 1, y: 2, w: 100, h: 100 }, p: { x: 1, y: 2, w: 100, h: 100 } } };

    // a server that keeps one user's run of a guide with a Step on each page, over page loads
    function tour(pages, leavePage) {
        var server = { status: "new", at: 0, log: [], fail: {}, went: [] };
        var stepAt = (i) => Object.assign({ index: i, id: "s" + (i + 1), content: { id: "c" + (i + 1) } }, pages[i] ? { page: pages[i] } : {});
        server.list = () => {
            server.log.push("list");
            return { guides: server.status === "new" || server.status === "in-progress" ? [guideWithEmbed({ trigger: { type: "screen", screen: pages[0], match: "is" }, leavePage: leavePage || "resume", status: server.status, steps: pages.length, step: stepAt(server.at) })] : [] };
        };
        server.calls = (action, req) => {
            server.log.push(action + (req.params.step ? ":" + req.params.step : "") + (req.params.reason ? ":" + req.params.reason : ""));
            if (server.fail[action]) {
                return server.fail[action];
            }
            if (action === "claim") {
                server.status = "in-progress";
                return { claimed: true, step: stepAt(0) };
            }
            if (server.status !== "in-progress") {
                return { status: server.status };
            }
            if (action === "close") {
                server.status = "closed";
                return { status: "closed" };
            }
            server.at = Math.max(server.at, Number(req.params.step.slice(1)));
            if (server.at >= pages.length) {
                server.status = "completed";
                return { status: "completed" };
            }
            return { status: "in-progress", step: stepAt(server.at) };
        };
        // without the lists, which come more often than the test cares for
        server.sent = () => server.log.filter((l) => l !== "list");
        return server;
    }

    // opens the fixture, on this load and every later one, with the server; an app with a router of its own by default
    function openTour(server, config, extra) {
        var first = true;
        cy.on("window:before:load", (win) => {
            win.guidesTest = Object.assign({ settings: switchOn, guides: server.list, calls: server.calls, keepStorage: !first, config: config || {
                guide_navigation_callback: (page) => {
                    server.went.push(page);
                    win.history.pushState({}, "", page);
                }
            } }, extra || {});
            win.loads = first ? 1 : 2;
            first = false;
        });
        cy.visit(fixture);
        waitForList();
    }

    function goTo(page) {
        cy.window().then((win) => win.history.pushState({}, "", page));
    }

    function shows() {
        return cy.window().should((win) => expect(frame(win), "a Step is shown").to.not.equal(null));
    }

    function showsNothing() {
        cy.wait(300);
        return cy.window().should((win) => expect(frame(win), "nothing is shown").to.equal(null));
    }

    // Next on the Step of this page, as the embed sends it when the next Step is on another page
    function next(step, page) {
        cy.window().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: step });
            fromEmbed(win, page ? { guide: "move", guide_id: GUIDE_ID, page: page } : { close: 1 });
            if (page) {
                fromEmbed(win, { close: 1 });
            }
        });
    }

    it("makes an address on the site itself from any saved page", () => {
        var at = new URL("https://shop.example.com/app/?a=1#/home");
        expect(guidePageUrl("/checkout", at)).to.equal("https://shop.example.com/checkout");
        expect(guidePageUrl("#/checkout", at)).to.equal("https://shop.example.com/app/?a=1#/checkout");
        expect(guidePageUrl("//evil.example.com/x", at)).to.equal("https://shop.example.com//evil.example.com/x");
        expect(guidePageUrl("https://evil.example.com/x", at)).to.equal("https://shop.example.com/x");
        expect(new URL(guidePageUrl("javascript:alert(1)", at)).origin).to.equal("https://shop.example.com");
    });
    ["//evil.example.com/x", "/\\evil.example.com/x", "/\t/evil.example.com/x"].forEach((page) => {
        it("never gives the site's navigate function a page of another site: " + JSON.stringify(page), () => {
            var server = tour(["/pricing", page]);
            openTour(server);
            goTo("/pricing");
            shows();
            next("s1", page);
            showsNothing().then((win) => {
                expect(server.went).to.deep.equal([]);
                expect(win.location.pathname).to.equal("/pricing");
            });
        });
    });
    it("runs a two-page tour to completed in a single-page app, through the site's navigate function", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server);
        goTo("/pricing");
        shows();
        next("s1", "/checkout");
        cy.location("pathname").should("equal", "/checkout");
        shows();
        next("s2");
        showsNothing().then(() => {
            expect(server.went).to.deep.equal(["/checkout"]);
            expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2"]);
            expect(server.status).to.equal("completed");
        });
    });
    it("runs a two-page tour to completed with a normal page load, and claims it once", () => {
        var server = tour(["/pricing", HERE]);
        openTour(server, {});
        goTo("/pricing");
        shows();
        next("s1", HERE);
        cy.window().should((win) => {
            expect(win.loads).to.equal(2);
            expect(win.location.pathname).to.equal(HERE);
            expect(win.guidesRun).to.not.equal(undefined);
            expect(frame(win)).to.not.equal(null);
        });
        next("s2");
        showsNothing().then(() => {
            expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2"]);
            expect(server.status).to.equal("completed");
        });
    });
    it("goes to a hash route without a page load when the site gives no navigate function", () => {
        var server = tour(["#/pricing", "#/checkout"]);
        openTour(server, {});
        cy.window().then((win) => {
            win.location.hash = "#/pricing";
        });
        shows();
        next("s1", "#/checkout");
        cy.location("hash").should("equal", "#/checkout");
        shows().then((win) => {
            expect(win.loads).to.equal(1);
            expect(server.sent()).to.deep.equal(["claim", "progress:s1"]);
        });
    });
    ["resume", "end"].forEach((leavePage) => {
        it("resumes at the same Step after a reload, leavePage " + leavePage, () => {
            var server = tour([HERE, HERE, "/checkout"], leavePage);
            openTour(server);
            shows();
            cy.window().then((win) => fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" }));
            cy.reload();
            cy.window().should((win) => {
                expect(win.loads).to.equal(2);
                expect(win.guidesRun.logs.some((m) => m.indexOf("resuming at Step [1]") !== -1)).to.equal(true);
                expect(frame(win)).to.not.equal(null);
                expect(win.localStorage.getItem(RETRIES_KEY)).to.equal(null);
            }).then(() => {
                expect(server.sent()).to.deep.equal(["claim", "progress:s1"]);
                expect(server.status).to.equal("in-progress");
            });
        });
    });
    it("closes a guide that ends on leaving when the visitor leaves its page in a single-page app, and not on a new query string", () => {
        var server = tour(["/pricing", "/checkout"], "end");
        openTour(server);
        goTo("/pricing");
        shows().then((win) => embedShows(win));
        goTo("/pricing?plan=2");
        cy.wait(200);
        shows();
        goTo("/checkout");
        showsNothing();
        goTo("/pricing");
        showsNothing().then(() => {
            expect(server.sent()).to.deep.equal(["claim", "close:left page"]);
            expect(server.status).to.equal("closed");
        });
    });
    it("closes a guide that ends on leaving on the next page load, before the list, when that is another page", () => {
        var server = tour(["/pricing", "/checkout"], "end");
        openTour(server);
        goTo("/pricing");
        shows().then((win) => {
            embedShows(win);
            win.location.assign(HERE);
        });
        cy.window().should((win) => {
            expect(win.loads).to.equal(2);
            expect(server.log.slice(-2)).to.deep.equal(["close:left page", "list"]);
            expect(win.localStorage.getItem(RETRIES_KEY)).to.equal(null);
        });
        showsNothing().then(() => expect(server.status).to.equal("closed"));
    });
    it("keeps a guide that ends on leaving when the browser brings its page back as it was, unless another page closed it", () => {
        var server = tour(["/pricing", "/checkout"], "end");
        openTour(server);
        goTo("/pricing");
        shows().then((win) => {
            embedShows(win);
            var leaveAndReturn = (meanwhile) => {
                win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: true }));
                expect(JSON.parse(win.localStorage.getItem(RETRIES_KEY))).to.have.length(1);
                meanwhile();
                win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
            };
            leaveAndReturn(() => {});
            expect(win.localStorage.getItem(RETRIES_KEY)).to.equal(null);
            expect(frame(win)).to.not.equal(null);
            leaveAndReturn(() => {
                // another page of the site sent the close
                win.localStorage.removeItem(RETRIES_KEY);
                server.status = "closed";
            });
            expect(frame(win)).to.equal(null);
            expect(server.sent()).to.deep.equal(["claim"]);
        });
    });
    it("keeps the run when the visitor leaves the page, and shows the Step again each time they are back", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server);
        goTo("/pricing");
        shows();
        goTo("/help");
        showsNothing();
        cy.window().then((win) => win.history.back());
        shows();
        cy.window().then((win) => win.history.forward());
        showsNothing();
        cy.window().then((win) => win.history.back());
        shows().then(() => expect(server.sent()).to.deep.equal(["claim"]));
    });
    it("shows the next Step again after back and forward, and nothing on the page of the Step that is done", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server);
        goTo("/pricing");
        shows();
        next("s1", "/checkout");
        shows();
        cy.window().then((win) => win.history.back());
        cy.location("pathname").should("equal", "/pricing");
        showsNothing();
        cy.window().then((win) => win.history.forward());
        shows().then(() => expect(server.sent()).to.deep.equal(["claim", "progress:s1"]));
    });
    it("keeps a Step without a page on the screen on every page, unless the guide ends on leaving", () => {
        var server = tour(["/pricing", null]);
        openTour(server);
        goTo("/pricing");
        shows();
        cy.window().then((win) => fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" }));
        goTo("/help");
        cy.wait(300);
        shows();
        next("s2");
        showsNothing().then(() => expect(server.status).to.equal("completed"));
    });
    it("moves on once when Next is pressed twice", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server);
        goTo("/pricing");
        shows().then((win) => {
            [{ guide: "progress", guide_id: GUIDE_ID, step: "s1" }, { guide: "progress", guide_id: GUIDE_ID, step: "s1" }, { guide: "move", guide_id: GUIDE_ID, page: "/checkout" }, { guide: "move", guide_id: GUIDE_ID, page: "/checkout" }, { close: 1 }].forEach((m) => fromEmbed(win, m));
        });
        shows().then((win) => {
            expect(win.location.pathname).to.equal("/checkout");
            expect(server.went).to.deep.equal(["/checkout"]);
            expect(server.status).to.equal("in-progress");
            expect(server.at).to.equal(1);
        });
    });
    [{ httpStatus: 503, body: { result: "Error" } }, "no-answer"].forEach((failure) => {
        it("goes on after a failed progress and sends it again before the list: " + JSON.stringify(failure), () => {
            var server = tour(["/pricing", "/checkout"]);
            server.fail.progress = failure;
            openTour(server, { guide_navigation_callback: (page) => {
                // the server is back by then
                server.fail = {};
                server.went.push(page);
                cy.state("window").history.pushState({}, "", page);
            } });
            goTo("/pricing");
            shows();
            next("s1", "/checkout");
            cy.window({ timeout: 8000 }).should((win) => {
                expect(server.went).to.deep.equal(["/checkout"]);
                expect(frame(win)).to.not.equal(null);
                expect(win.localStorage.getItem(RETRIES_KEY)).to.equal(null);
            }).then(() => {
                expect(server.log.slice(-3)).to.deep.equal(["progress:s1", "progress:s1", "list"]);
            });
        });
    });
    [{ status: "closed" }, { status: "completed" }, { status: "none" }, { httpStatus: 404, body: { result: "Guide or Step not found" } }].forEach((answer) => {
        it("stays when the progress answer is " + JSON.stringify(answer), () => {
            var server = tour(["/pricing", "/checkout"]);
            server.fail.progress = answer;
            openTour(server);
            goTo("/pricing");
            shows().then(() => {
                // the list agrees with the answer: the run is not there any more
                server.status = "gone";
            });
            next("s1", "/checkout");
            showsNothing().then((win) => {
                expect(server.went).to.deep.equal([]);
                expect(win.location.pathname).to.equal("/pricing");
            });
        });
    });
    ["resume", "end"].forEach((leavePage) => {
        it("does not take the visitor along when they went to another page before the progress was answered, leavePage " + leavePage, () => {
            var server = tour(["/pricing", "/checkout"], leavePage);
            server.fail.progress = "no-answer";
            openTour(server);
            goTo("/pricing");
            shows();
            next("s1", "/checkout");
            goTo("/help");
            cy.wait(5500);
            cy.window().then((win) => {
                expect(win.location.pathname).to.equal("/help");
                expect(server.went).to.deep.equal([]);
                expect(frame(win)).to.equal(null);
                expect(server.sent().indexOf("close:left page") !== -1).to.equal(leavePage === "end");
            });
        });
    });
    it("closes the guide while a progress has no answer yet, and does not show it again", () => {
        var server = tour(["/pricing", "/pricing"]);
        server.fail = { progress: "no-answer", close: { httpStatus: 503, body: { result: "Error" } } };
        openTour(server);
        goTo("/pricing");
        shows().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(11000);
        // the server never got the close, so its list still has the run in progress on this page
        cy.window().then((win) => {
            expect(server.log[server.log.length - 1]).to.equal("list");
            expect(server.status).to.equal("in-progress");
            expect(frame(win)).to.equal(null);
        });
    });
    var refusals = {
        "returns false": () => false,
        "throws": () => {
            throw new Error("not now");
        },
        "does nothing": () => undefined
    };
    Object.keys(refusals).forEach((name) => {
        it("keeps the run when guide_navigation_callback " + name + ", and shows the Step once the visitor opens that page", () => {
            var server = tour(["/pricing", "/checkout"]);
            openTour(server, { guide_navigation_callback: refusals[name] });
            goTo("/pricing");
            shows();
            next("s1", "/checkout");
            showsNothing().then((win) => {
                expect(win.location.pathname).to.equal("/pricing");
                expect(win.loads).to.equal(1);
            });
            goTo("/checkout");
            shows().then(() => expect(server.sent()).to.deep.equal(["claim", "progress:s1"]));
        });
    });
    it("does not go to the next page when the visitor opts out meanwhile", () => {
        var server = tour(["/pricing", "/checkout"]);
        server.fail.progress = "no-answer";
        openTour(server);
        goTo("/pricing");
        shows();
        next("s1", "/checkout");
        cy.window().then((win) => win.Countly.opt_out());
        cy.wait(5500);
        cy.window().then((win) => {
            expect(server.went).to.deep.equal([]);
            expect(win.location.pathname).to.equal("/pricing");
            expect(frame(win)).to.equal(null);
        });
    });
    it("shows the Step again without a new claim when the content consent is taken back and given again", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server, { require_consent: true, consents: ["content"] });
        goTo("/pricing");
        shows().then((win) => win.Countly.remove_consent("content"));
        showsNothing().then((win) => win.Countly.add_consent("content"));
        shows().then(() => expect(server.sent()).to.deep.equal(["claim"]));
    });
    // takes the guides away while they run and gives them back, in the same page load
    const pauses = {
        "opts out and in again": [(win) => win.Countly.opt_out(), (win) => win.Countly.opt_in()],
        "takes the content consent back and gives it again": [(win) => win.Countly.remove_consent("content"), (win) => win.Countly.add_consent("content")]
    };
    Object.keys(pauses).forEach((name) => {
        const [off, on] = pauses[name];
        const resumed = (win) => win.guidesRun.logs.filter((m) => m.indexOf("resuming at Step [1]") !== -1).length;
        // a two-page tour in an app with a router of its own, at its second Step
        function atSecondStep() {
            var server = tour(["/pricing", "/checkout"]);
            openTour(server, { require_consent: true, consents: ["content"], guide_navigation_callback: (page) => cy.state("window").history.pushState({}, "", page) });
            goTo("/pricing");
            shows();
            next("s1", "/checkout");
            cy.location("pathname").should("equal", "/checkout");
            shows().then((win) => expect(resumed(win)).to.equal(1));
            return server;
        }
        function pause(server) {
            var lists;
            cy.window().then((win) => {
                off(win);
                expect(frame(win), "while the guides are off").to.equal(null);
                lists = server.log.filter((l) => l === "list").length;
                on(win);
            });
            // up to two calls that get no answer go out again before the list, 5 seconds each
            cy.window({ timeout: 15000 }).should(() => expect(server.log.filter((l) => l === "list").length).to.be.above(lists));
        }

        it("shows a later Step again, each time, when the visitor " + name, () => {
            var server = atSecondStep();
            // its frame still loads
            cy.window().then((win) => expect(frame(win).style.visibility).to.equal("hidden"));
            pause(server);
            shows().then((win) => {
                embedShows(win, 2);
                expect(frame(win).style.visibility).to.equal("");
            });
            pause(server);
            shows().then((win) => expect(resumed(win)).to.equal(3));
            next("s2");
            showsNothing().then(() => {
                expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2"]);
                expect(server.status).to.equal("completed");
            });
        });
        it("shows a later Step that waited for a content request, when the visitor " + name, () => {
            var server = tour(["/pricing", "/checkout"]);
            server.status = "in-progress";
            server.at = 1;
            openTour(server, { require_consent: true, consents: ["content"], request_timeout_duration: 3 }, { content: "no-answer" });
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.window({ timeout: 10000 }).should((win) => expect(win.guidesRun.requests.some((r) => r.params && r.params.method === "queue")).to.equal(true));
            goTo("/checkout");
            cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("waits for its answer") !== -1)).to.equal(true));
            pause(server);
            cy.window({ timeout: 15000 }).should((win) => expect(frame(win), "the Step").to.not.equal(null));
            cy.window().then(() => expect(server.sent()).to.deep.equal([]));
        });
        [{ httpStatus: 503, body: { result: "Error" } }, "no-answer"].forEach((failure) => {
            const how = ", when the visitor " + name + " and the server did not get it: " + JSON.stringify(failure);
            it("does not bring back a guide that the visitor closed" + how, () => {
                var server = atSecondStep();
                cy.window().then((win) => {
                    server.fail.close = failure;
                    fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
                    fromEmbed(win, { close: 1 });
                });
                pause(server);
                showsNothing().then((win) => {
                    expect(server.status).to.equal("in-progress");
                    expect(resumed(win)).to.equal(1);
                });
            });
            it("does not bring back a guide that the visitor finished" + how, () => {
                var server = atSecondStep();
                cy.window().then(() => {
                    server.fail.progress = failure;
                });
                next("s2");
                pause(server);
                showsNothing().then((win) => {
                    expect(server.status).to.equal("in-progress");
                    expect(resumed(win)).to.equal(1);
                });
            });
        });
    });
    it("shows a Step once when the list comes again and still has it", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server);
        goTo("/pricing");
        shows();
        next("s1", "/checkout");
        cy.location("pathname").should("equal", "/checkout");
        shows().then(() => {
            server.fail.progress = { httpStatus: 503, body: { result: "Error" } };
            server.log = [];
        });
        next("s2");
        cy.window().should(() => expect(server.log).to.include("list"));
        showsNothing().then((win) => {
            expect(server.status).to.equal("in-progress");
            expect(win.guidesRun.logs.filter((m) => m.indexOf("resuming at Step [1]") !== -1)).to.have.length(1);
        });
    });
    it("does not show a Step on another page when the visitor moved on while it was claimed", () => {
        var server = tour(["/pricing", "/checkout"]);
        server.fail.claim = "no-answer";
        openTour(server);
        goTo("/pricing");
        cy.window().should(() => expect(server.sent()).to.deep.equal(["claim"]));
        goTo("/help");
        cy.window().then(() => {
            // the claim did reach the server
            server.status = "in-progress";
        });
        cy.wait(5500);
        showsNothing();
        goTo("/pricing");
        shows().then(() => expect(server.sent()).to.deep.equal(["claim"]));
    });
    it("holds the content that waited until the next Step has shown", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server, undefined, { content: contentAnswer });
        goTo("/pricing");
        shows().then((win) => win.Countly.content.enterContentZone());
        cy.wait(5000);
        next("s1", "/checkout");
        cy.window().should((win) => {
            expect(win.location.pathname).to.equal("/checkout");
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("guideId=");
        });
        next("s2");
        cy.window().should((win) => {
            expect(server.status).to.equal("completed");
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
    });
    it("shows the content that waited when the visitor stays", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server, { guide_navigation_callback: () => undefined }, { content: contentAnswer });
        goTo("/pricing");
        shows().then((win) => win.Countly.content.enterContentZone());
        cy.wait(5000);
        next("s1", "/checkout");
        cy.window({ timeout: 8000 }).should((win) => {
            expect(frame(win)).to.not.equal(null);
            expect(frame(win).src).to.contain("content-1");
        });
    });
    it("uses the guide_navigation_callback set on Countly before init", () => {
        var server = tour(["/pricing", "/checkout"]);
        openTour(server, undefined, { globalConfig: true });
        goTo("/pricing");
        shows();
        next("s1", "/checkout");
        shows().then((win) => {
            expect(server.went).to.deep.equal(["/checkout"]);
            expect(win.location.pathname).to.equal("/checkout");
            expect(win.loads).to.equal(1);
        });
    });
    it("ignores a guide_navigation_callback that is not a function", () => {
        var server = tour(["#/pricing", "#/checkout"]);
        openTour(server, { guide_navigation_callback: "/checkout" });
        cy.window().then((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("guide_navigation_callback must be a function") !== -1)).to.equal(true);
        });
    });

    describe("the guide events", () => {
        const ENGAGED_KEY = "GUIDES_APP_KEY/cly_guide_engaged";

        // what the embed sends, in its order (the bridge contract)
        function send(win, key, segmentation) {
            fromEmbed(win, { event: [{ key: key, count: 1, segmentation: Object.assign({ guide_id: GUIDE_ID }, segmentation) }] });
        }
        function stepShows(step, isNew) {
            shows().then((win) => {
                if (isNew) {
                    send(win, "[CLY]_guide_started", {});
                }
                send(win, "[CLY]_content_shown", { content_id: "c" + step, step: step });
            });
        }
        function press(step) {
            cy.window().then((win) => send(win, "[CLY]_guide_engaged", { step: step }));
        }
        function finish(step) {
            press(step);
            cy.window().then((win) => {
                fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s" + step });
                send(win, "[CLY]_guide_completed", { steps: step, dur: 7 });
                fromEmbed(win, { close: 1 });
            });
        }
        function closeStep(step) {
            cy.window().then((win) => {
                send(win, "[CLY]_guide_closed", { step: step, reason: "closed" });
                fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
                fromEmbed(win, { close: 1 });
            });
        }
        // the guide events recorded since the first page load, wherever the SDK holds them: a page that goes away leaves
        // its events, in a request, to the next page
        function allGuideEvents(win) {
            var waiting = JSON.parse(win.localStorage.getItem("GUIDES_APP_KEY/cly_queue") || "[]");
            var sent = waiting.concat(win.Countly._internals.getRequestQueue()).filter((r) => r.events).map((r) => JSON.parse(r.events));
            return [].concat.apply([], sent).concat(win.Countly._internals.getEventQueue()).filter((e) => e.key.indexOf("[CLY]_guide_") === 0);
        }
        // the same, as [name, segments without guide_id]
        function recorded(win) {
            return allGuideEvents(win).map((e) => {
                expect(e.count).to.equal(1);
                expect(e.segmentation.guide_id).to.equal(GUIDE_ID);
                var rest = Object.assign({}, e.segmentation);
                delete rest.guide_id;
                return [e.key.replace("[CLY]_guide_", ""), rest];
            });
        }
        function expectEvents(expected) {
            showsNothing().then((win) => expect(recorded(win)).to.deep.equal(expected));
        }
        function loaded(times) {
            cy.window().should((win) => {
                expect(win.loads).to.equal(times);
                expect(win.guidesRun && win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has") !== -1)).to.equal(true);
            });
        }
        const leftPage = (step) => ["closed", { step: step, reason: "left page" }];

        [["in a single-page app", "/checkout", undefined], ["with a page load", HERE, {}]].forEach((c) => {
            it("records each event of a two-page tour once, " + c[0], () => {
                var server = tour(["/pricing", c[1]]);
                openTour(server, c[2]);
                goTo("/pricing");
                stepShows(1, true);
                press(1);
                next("s1", c[1]);
                if (c[2]) {
                    loaded(2);
                }
                cy.location("pathname").should("equal", c[1]);
                stepShows(2);
                finish(2);
                expectEvents([["started", {}], ["engaged", { step: 1 }], ["engaged", { step: 2 }], ["completed", { steps: 2, dur: 7 }]]);
                cy.window().then((win) => {
                    expect(server.status).to.equal("completed");
                    expect(win.localStorage.getItem(ENGAGED_KEY)).to.equal(null);
                });
            });
        });
        [
            ["an event whitelist", { ew: ["purchase"] }],
            ["an event blacklist", { eb: ["[CLY]_guide_started"] }],
            ["a segmentation whitelist", { sw: ["plan"] }],
            ["a low value limit", { lvs: 5 }],
        ].forEach(([name, settings]) => {
            it("records the guide events whole while the behavior settings have " + name, () => {
                openTour(tour(["/pricing", "/checkout"], "end"), undefined, { settings: { c: Object.assign({ eg: true }, settings) } });
                goTo("/pricing");
                stepShows(1, true);
                press(1);
                goTo("/help");
                expectEvents([["started", {}], ["engaged", { step: 1 }], leftPage(1)]);
            });
        });
        it("needs the content consent, and no other, for a guide event that the site records", () => {
            open({ settings: { c: { cet: false } }, config: { require_consent: true } });
            cy.window().should((win) => expect(win.guidesRun && win.Countly).to.not.equal(undefined));
            cy.window().then((win) => {
                var record = () => win.Countly.add_event({ key: "[CLY]_guide_engaged", segmentation: { guide_id: GUIDE_ID, step: 1 } });
                win.Countly.add_consent("events");
                record();
                expect(recorded(win)).to.deep.equal([]);
                win.Countly.remove_consent("events");
                win.Countly.add_consent("content");
                record();
                expect(recorded(win)).to.deep.equal([["engaged", { step: 1 }]]);
            });
        });
        it("keeps the guide events out of the chain of the site's own events", () => {
            openTour(tour(["/pricing"]));
            goTo("/pricing");
            cy.window().then((win) => win.Countly.add_event({ key: "first" }));
            stepShows(1, true);
            cy.window().then((win) => {
                win.Countly.add_event({ key: "second" });
                var events = win.Countly._internals.getEventQueue();
                var first = events.filter((e) => e.key === "first")[0];
                expect(events.filter((e) => e.key === "second")[0].peid).to.equal(first.id);
                expect(allGuideEvents(win)[0]).to.not.have.property("peid");
            });
        });
        it("records Closed with the Step on the screen when the visitor leaves the page in a single-page app, once", () => {
            var server = tour(["/pricing", "/pricing", "/checkout"], "end");
            // the Step on the screen comes from the embed, also while the server has not answered the progress
            server.fail.progress = "no-answer";
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            press(1);
            cy.window().then((win) => {
                win.Countly.content.setGlobalContentSegmentation({ plan: "pro" });
                fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            });
            stepShows(2);
            goTo("/help");
            showsNothing();
            goTo("/pricing");
            goTo("/help");
            // with the global content segmentation, as the events of the embed
            expectEvents([["started", {}], ["engaged", { step: 1 }], ["closed", { step: 2, reason: "left page", plan: "pro" }]]);
            cy.window().then(() => expect(server.sent().filter((c) => c === "close:left page")).to.have.length(1));
        });
        it("keeps the run of a guide that resumes: leaving the page records nothing, and Engaged counts once per Step", () => {
            var server = tour(["/pricing", "/checkout"]);
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            press(1);
            goTo("/help");
            showsNothing();
            goTo("/pricing");
            stepShows(1);
            press(1);
            next("s1", "/checkout");
            cy.location("pathname").should("equal", "/checkout");
            stepShows(2);
            closeStep(2);
            expectEvents([["started", {}], ["engaged", { step: 1 }], ["closed", { step: 2, reason: "closed" }]]);
        });
        ["resume", "end"].forEach((leavePage) => {
            it("records nothing again after a reload, leavePage " + leavePage, () => {
                var server = tour([HERE, "/checkout"], leavePage);
                openTour(server);
                stepShows(1, true);
                press(1);
                cy.reload();
                loaded(2);
                stepShows(1);
                press(1);
                cy.window().then((win) => expect(recorded(win)).to.deep.equal([["started", {}], ["engaged", { step: 1 }]]));
            });
        });
        it("records left page on the next page load, at the time the visitor left, and once when the close has to be sent again", () => {
            var server = tour(["/pricing", "/checkout"], "end");
            var leftAt;
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            cy.window().then((win) => {
                server.fail.close = { httpStatus: 503, body: { result: "Error" } };
                leftAt = Date.now();
                win.location.assign(HERE);
            });
            loaded(2);
            cy.wait(1500);
            cy.window().then((win) => {
                expect(recorded(win)).to.deep.equal([["started", {}], leftPage(1)]);
                var closed = allGuideEvents(win).filter((e) => e.key === "[CLY]_guide_closed")[0];
                expect(closed.timestamp).to.be.within(leftAt, leftAt + 1000);
                expect(closed.cvid).to.equal("");
                expect(JSON.parse(win.localStorage.getItem(RETRIES_KEY))).to.deep.equal([{ action: "close", guide_id: GUIDE_ID, extra: { reason: "left page" }, device_id: "guides-device-1" }]);
            });
            // the server still has the run in progress: the closed guide does not show again
            goTo("/pricing");
            showsNothing().then(() => {
                server.fail = {};
            });
            cy.visit(fixture);
            cy.window().should((win) => {
                expect(server.status).to.equal("closed");
                expect(win.localStorage.getItem(RETRIES_KEY)).to.equal(null);
            });
            expectEvents([["started", {}], leftPage(1)]);
        });
        it("records left page once when another page closed the guide and the browser brings its page back", () => {
            var server = tour(["/pricing", "/checkout"], "end");
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            cy.window().then((win) => {
                win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: true }));
                // another page recorded the event, and its close failed: it is kept to be sent again
                var kept = JSON.parse(win.localStorage.getItem(RETRIES_KEY));
                expect(kept[0].left.step).to.equal(1);
                delete kept[0].left;
                delete kept[0].not_on;
                win.localStorage.setItem(RETRIES_KEY, JSON.stringify(kept));
                win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
                expect(frame(win)).to.equal(null);
            });
            expectEvents([["started", {}]]);
        });
        it("records left page with the Step that was shown when the visitor goes elsewhere after Next", () => {
            var server = tour(["/pricing", "/checkout"], "end");
            server.fail.progress = "no-answer";
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            press(1);
            next("s1", "/checkout");
            goTo("/help");
            cy.wait(5500);
            expectEvents([["started", {}], ["engaged", { step: 1 }], leftPage(1)]);
        });
        it("records one Closed when the visitor closes the guide and leaves the page at once", () => {
            var server = tour(["/pricing", "/checkout"], "end");
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            // the embed's Closed event is here, its close message is not yet
            cy.window().then((win) => send(win, "[CLY]_guide_closed", { step: 1, reason: "closed" }));
            goTo("/help");
            cy.wait(200);
            cy.window().then((win) => {
                fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
                fromEmbed(win, { close: 1 });
            });
            expectEvents([["started", {}], ["closed", { step: 1, reason: "closed" }]]);
            cy.window().then(() => expect(server.sent()).to.deep.equal(["claim", "close:closed"]));
        });
        it("does not show a finished guide again while the server has not taken its last progress", () => {
            var server = tour([HERE]);
            server.fail.progress = { httpStatus: 503, body: { result: "Error" } };
            openTour(server);
            stepShows(1, true);
            finish(1);
            showsNothing();
            cy.reload();
            loaded(2);
            expectEvents([["started", {}], ["engaged", { step: 1 }], ["completed", { steps: 1, dur: 7 }]]);
            cy.window().then(() => expect(server.status).to.equal("in-progress"));
        });
        it("counts Engaged again in a new run of the guide", () => {
            var server = tour([HERE, "/checkout"]);
            openTour(server);
            stepShows(1, true);
            press(1);
            cy.window().then(() => {
                // the run ended on another device, and the guide may show again
                server.status = "new";
            });
            cy.reload();
            loaded(2);
            stepShows(1, true);
            press(1);
            cy.window().then((win) => expect(recorded(win).map((e) => e[0])).to.deep.equal(["started", "engaged", "started", "engaged"]));
        });
        it("records no event of its own when the visitor opts out", () => {
            var server = tour(["/pricing", "/checkout"], "end");
            openTour(server);
            goTo("/pricing");
            stepShows(1, true);
            cy.window().then((win) => win.Countly.opt_out());
            goTo("/help");
            expectEvents([["started", {}]]);
        });

        // the runs the browser claimed, as the SDK stores them
        const RUNS_KEY = "GUIDES_APP_KEY/cly_guide_runs";
        const contentRequests = (win) => win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue");
        const started = (win) => recorded(win).filter((e) => e[0] === "started").length;
        function logCount(win, text) {
            return win.guidesRun.logs.filter((m) => m.indexOf(text) !== -1).length;
        }
        // makes one time limit of the SDK shorter, on this page load and every later one
        function shorten(from, to) {
            cy.on("window:before:load", (win) => {
                var setTimeoutBefore = win.setTimeout;
                win.setTimeout = (callback, delay, ...rest) => setTimeoutBefore.call(win, callback, delay === from ? to : delay, ...rest);
            });
        }
        // the server's answer for the page of the guide frame
        function embedPage(reply) {
            cy.intercept(SERVER + "/_external/content/render*", (req) => req.reply(Object.assign({ statusCode: 200, headers: { "content-type": "text/html" }, body: "<html><body>guide</body></html>" }, reply)));
        }
        // a second guide for the same page
        const OTHER_ID = "6763a1f0c0ffee0000000009";
        function withOther(server) {
            var list = server.list;
            server.list = () => ({ guides: list().guides.concat(guideWithEmbed({ id: OTHER_ID, trigger: { type: "screen", screen: "/pricing", match: "is" } })) });
        }
        // the stored runs get older, or change otherwise
        function changeRuns(change) {
            cy.window().then((win) => {
                var runs = JSON.parse(win.localStorage.getItem(RUNS_KEY));
                runs.forEach(change);
                win.localStorage.setItem(RUNS_KEY, JSON.stringify(runs));
            });
        }

        ["resume", "end"].forEach((leavePage) => {
            it("removes a guide frame the page's policy blocks at once, tries no guide again, and records Started when it shows on a later page load, leavePage " + leavePage, () => {
                var server = tour(["/pricing"], leavePage);
                var extra = { policy: "frame-src 'self'", content: contentAnswer };
                withOther(server);
                openTour(server, undefined, extra);
                goTo("/pricing");
                cy.window().should((win) => {
                    expect(logCount(win, "Add that address to the frame-src directive")).to.equal(1);
                    expect(logCount(win, "blocks frames from [" + SERVER + "], so the guide [" + GUIDE_ID + "] can not show")).to.equal(1);
                    expect(frame(win)).to.equal(null);
                });
                goTo("/help");
                goTo("/pricing");
                cy.window().then((win) => win.Countly.content.enterContentZone());
                cy.wait(5000);
                cy.window().then((win) => {
                    expect(frame(win)).to.equal(null);
                    // no other guide is claimed and no content is asked for: both would be lost
                    expect(server.sent()).to.deep.equal(["claim"]);
                    expect(contentRequests(win)).to.have.length(0);
                    expect(logCount(win, "Add that address to the frame-src directive")).to.equal(1);
                    expect(recorded(win)).to.deep.equal([]);
                    delete extra.policy;
                });
                cy.visit(fixture);
                loaded(2);
                goTo("/pricing");
                stepShows(1);
                finish(1);
                cy.window().then((win) => {
                    // the run went on: the first call after its claim is its progress
                    expect(server.sent().slice(0, 2)).to.deep.equal(["claim", "progress:s1"]);
                    expect(recorded(win)).to.deep.equal([["started", {}], ["engaged", { step: 1 }], ["completed", { steps: 1, dur: 7 }]]);
                });
            });
        });
        it("keeps the guide when a report-only policy or the policy for another address reports", () => {
            var server = tour(["/pricing"]);
            openTour(server);
            goTo("/pricing");
            shows().then((win) => {
                var report = (init) => win.document.dispatchEvent(new win.SecurityPolicyViolationEvent("securitypolicyviolation", Object.assign({ documentURI: win.location.href, violatedDirective: "frame-src", effectiveDirective: "frame-src", originalPolicy: "frame-src 'self'", disposition: "enforce", blockedURI: SERVER, statusCode: 200 }, init)));
                report({ disposition: "report" });
                report({ blockedURI: "https://other.example.com" });
                report({ effectiveDirective: "img-src", violatedDirective: "img-src" });
                expect(frame(win)).to.not.equal(null);
                report({});
                expect(frame(win)).to.equal(null);
            });
        });
        it("never shows an error page in the guide frame, closes it after the limit, and lets another guide show", () => {
            shorten(10000, 1500);
            embedPage({ statusCode: 500, body: "<html><body>error</body></html>" });
            var server = tour(["/pricing"]);
            withOther(server);
            openTour(server);
            goTo("/pricing");
            shows().then((win) => expect(frame(win).src).to.contain(GUIDE_ID));
            cy.wait(800);
            cy.window().then((win) => {
                expect(frame(win).style.visibility, "the error page").to.equal("hidden");
            });
            cy.window().should((win) => {
                expect(logCount(win, "guides, The page of the guide [" + GUIDE_ID + "] loaded but did not show the guide")).to.equal(1);
                // the other guide has its turn
                expect(calls(win, "claim").map((r) => r.params.guide_id)).to.deep.equal([GUIDE_ID, OTHER_ID]);
            });
            cy.window().should((win) => expect(logCount(win, "loaded but did not show the guide")).to.equal(2));
            goTo("/help");
            goTo("/pricing");
            showsNothing().then((win) => {
                expect(calls(win, "claim")).to.have.length(2);
                expect(calls(win, "close")).to.have.length(0);
                expect(allGuideEvents(win)).to.deep.equal([]);
            });
        });
        it("shows the content that waited after a guide frame with an error page is closed", () => {
            shorten(10000, 6000);
            embedPage({ statusCode: 500, body: "<html><body>error</body></html>" });
            var server = tour(["/pricing"]);
            openTour(server, undefined, { content: contentAnswer });
            goTo("/pricing");
            shows().then((win) => win.Countly.content.enterContentZone());
            cy.window({ timeout: 12000 }).should((win) => {
                expect(logCount(win, "loaded but did not show the guide")).to.equal(1);
                expect(frame(win)).to.not.equal(null);
                expect(frame(win).src).to.contain("content-1");
            });
        });
        it("keeps a slow guide hidden until it says that its Step shows, and does not cut it off", () => {
            shorten(10000, 4000);
            embedPage({});
            var server = tour(["/pricing"]);
            openTour(server);
            goTo("/pricing");
            shows();
            cy.wait(2500);
            cy.window().then((win) => {
                expect(frame(win).style.visibility, "before the guide shows").to.equal("hidden");
                // another message is not the Step on the screen
                fromEmbed(win, { "content:ready": true });
                expect(frame(win).style.visibility).to.equal("hidden");
            });
            stepShows(1, true);
            cy.window().then((win) => expect(frame(win).style.visibility, "once the guide shows").to.equal(""));
            cy.wait(3000);
            cy.window().then((win) => {
                expect(frame(win)).to.not.equal(null);
                expect(recorded(win)).to.deep.equal([["started", {}]]);
            });
        });
        it("shows and records nothing for a guide that comes after the limit", () => {
            shorten(10000, 500);
            var late = [{ key: "[CLY]_guide_started", count: 1, segmentation: { guide_id: GUIDE_ID } }];
            embedPage({ body: "<html><body>guide<script>setTimeout(() => parent.postMessage({ event: " + JSON.stringify(late) + " }, '*'), 1500);</" + "script></body></html>" });
            var server = tour(["/pricing"]);
            openTour(server);
            goTo("/pricing");
            shows();
            cy.wait(2500);
            showsNothing().then((win) => {
                expect(recorded(win)).to.deep.equal([]);
                expect(server.status).to.equal("in-progress");
            });
        });
        it("removes a content frame the page's policy blocks at once, and asks for no more content in that page load", () => {
            open({ settings: { c: {} }, policy: "frame-src 'self'", content: contentAnswer });
            cy.window().should((win) => expect(win.Countly).to.not.equal(undefined));
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.window({ timeout: 10000 }).should((win) => {
                expect(logCount(win, "blocks frames from [" + SERVER + "], so the content can not show. Add that address to the frame-src directive")).to.equal(1);
                expect(frame(win)).to.equal(null);
            });
            cy.window().then((win) => {
                win.Countly.content.refreshContentZone();
            });
            cy.wait(3000);
            cy.window().then((win) => {
                expect(contentRequests(win)).to.have.length(1);
                expect(frame(win)).to.equal(null);
            });
        });

        it("records Started once when the answer of the claim is lost, also after a reload and in a guide that goes on", () => {
            var server = tour([HERE, "/checkout"]);
            server.fail.claim = "no-answer";
            openTour(server);
            cy.window().should(() => expect(server.sent()).to.deep.equal(["claim"])).then(() => {
                // the claim did reach the server
                server.status = "in-progress";
            });
            cy.wait(5200);
            stepShows(1);
            cy.window().then((win) => expect(recorded(win)).to.deep.equal([["started", {}]]));
            cy.reload();
            loaded(2);
            stepShows(1);
            press(1);
            next("s1", "/checkout");
            cy.location("pathname").should("equal", "/checkout");
            stepShows(2);
            finish(2);
            expectEvents([["started", {}], ["engaged", { step: 1 }], ["engaged", { step: 2 }], ["completed", { steps: 2, dur: 7 }]]);
        });
        it("records Started once when the claim is lost before it reaches the server", () => {
            var server = tour([HERE]);
            server.fail.claim = "no-answer";
            openTour(server);
            cy.wait(5500);
            showsNothing().then((win) => {
                expect(recorded(win)).to.deep.equal([]);
                server.fail = {};
            });
            cy.reload();
            loaded(2);
            stepShows(1, true);
            cy.window().then((win) => expect(recorded(win)).to.deep.equal([["started", {}]]));
            cy.reload();
            stepShows(1);
            cy.window().then((win) => expect(recorded(win)).to.deep.equal([["started", {}]]));
        });
        it("records Started when the claim is answered after the limit and the guide shows much later", () => {
            shorten(5000, 300);
            var claimed = 0;
            var server = tour([HERE]);
            cy.intercept(SERVER + "/**", (req) => {
                var path = new URL(req.url).pathname;
                var body = "";
                if (path === "/o/sdk") {
                    body = { c: { eg: true } };
                }
                else if (path === "/o/sdk/guides") {
                    // the list the SDK asks for after the limit does not have the slow claim yet
                    body = server.list();
                }
                else if (path === "/o/sdk/guides/claim") {
                    claimed++;
                    req.reply({ delay: 1500, statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: { claimed: true, step: guideWithEmbed().step } });
                    return;
                }
                req.reply({ statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: body });
            });
            open({ config: { fake_request_handler: null } });
            cy.window().should((win) => {
                expect(JSON.parse(win.localStorage.getItem(RUNS_KEY)).map((r) => [r.sure, r.started])).to.deep.equal([[true, false]]);
            }).then(() => {
                server.status = "in-progress";
            });
            changeRuns((run) => {
                run.at -= 3600000;
            });
            open({ keepStorage: true, config: { fake_request_handler: null } });
            stepShows(1);
            cy.window().then((win) => {
                expect(claimed).to.equal(1);
                expect(started(win)).to.equal(1);
            });
        });
        ["resume", "end"].forEach((leavePage) => {
            it("keeps the run when the visitor leaves before the first Step shows, and records Started when it does, leavePage " + leavePage, () => {
                var server = tour(["/pricing", "/checkout"], leavePage);
                openTour(server);
                goTo("/pricing");
                shows();
                goTo("/help");
                showsNothing().then((win) => {
                    expect(recorded(win)).to.deep.equal([]);
                });
                goTo("/pricing");
                // now with a page load
                shows().then((win) => win.location.assign(HERE));
                loaded(2);
                goTo("/pricing");
                stepShows(1);
                goTo("/help");
                showsNothing().then((win) => {
                    expect(server.sent()).to.deep.equal(leavePage === "end" ? ["claim", "close:left page"] : ["claim"]);
                    expect(recorded(win)).to.deep.equal([["started", {}]].concat(leavePage === "end" ? [leftPage(1)] : []));
                });
            });
        });
        it("records Started once when a second tab shows the same run", () => {
            var server = tour([HERE]);
            openTour(server);
            shows();
            // the other tab showed the run first
            changeRuns((run) => {
                run.started = true;
            });
            stepShows(1, true);
            cy.window().then((win) => expect(recorded(win)).to.deep.equal([]));
        });
        it("does not record Started for a run that another device or another user began", () => {
            var server = tour([HERE]);
            server.status = "in-progress";
            openTour(server);
            stepShows(1);
            cy.window().then((win) => {
                expect(recorded(win)).to.deep.equal([]);
                var run = { guide_id: GUIDE_ID, device_id: "guides-device-1", id: "a", at: Date.now() - 3600000, sure: false, started: false };
                // a claim without an answer from an hour ago, and one of another user
                win.localStorage.setItem(RUNS_KEY, JSON.stringify([run, Object.assign({}, run, { device_id: "another-device", id: "b", sure: true })]));
            });
            cy.reload();
            loaded(2);
            stepShows(1);
            cy.window().then((win) => {
                expect(recorded(win)).to.deep.equal([]);
                expect(JSON.parse(win.localStorage.getItem(RUNS_KEY)).map((r) => r.id)).to.deep.equal(["b"]);
            });
        });
    });

    describe("a router that replaces the page's body", () => {
        const contentRequests = (win) => win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue").length;

        // brings another page as such a router does: with the address some time before the new body, or right after it
        function swapTo(page, addressFirst) {
            if (addressFirst) {
                goTo(page);
                cy.wait(300);
            }
            cy.window().then((win) => {
                var body = win.document.createElement("body");
                body.innerHTML = "<h1>" + page + "</h1>";
                win.document.body.replaceWith(body);
                if (!addressFirst) {
                    win.history.pushState({}, "", page);
                }
            });
        }

        // the page gets a new body on the same address, as when a router shows its copy of a page first and then the new page
        function swapAgain() {
            cy.window().then((win) => {
                var body = win.document.createElement("body");
                body.innerHTML = win.document.querySelector("h1").outerHTML;
                win.document.body.replaceWith(body);
            });
        }

        // the page says that it is loading, or that it is there
        function busy(value) {
            cy.window().then((win) => win.document.documentElement.setAttribute("aria-busy", value));
        }

        // the guide and its server, with answers that take their time as over a network
        function openTourOnNetwork(server) {
            server.contentAsked = 0;
            cy.intercept("POST", SERVER + "/**", (req) => {
                var path = new URL(req.url).pathname;
                var fields = new URLSearchParams(req.body);
                var action = path.split("/guides/")[1];
                var body = { result: "Success" };
                if (path === "/o/sdk" && fields.get("method") === "sc") {
                    body = { v: 2, t: 1, c: { eg: true } };
                }
                else if (path === "/o/sdk/guides") {
                    body = server.list();
                }
                else if (path === "/o/sdk/content") {
                    server.contentAsked++;
                    body = contentAnswer;
                }
                else if (action) {
                    body = server.calls(action, { params: { step: fields.get("step"), reason: fields.get("reason") } });
                }
                req.reply({ statusCode: 200, delay: 100, headers: { "access-control-allow-origin": "*" }, body: body });
            });
            open({ config: { fake_request_handler: null } });
        }

        [["the address first", true], ["the body first", false]].forEach(([name, addressFirst]) => {
            it("shows a Step without a page again on the new page, and plays the guide to its end, " + name, () => {
                var server = tour([HERE, null]);
                openTour(server);
                shows();
                cy.window().then((win) => {
                    embedShows(win);
                    fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
                });
                swapTo("/help", addressFirst);
                shows().then((win) => {
                    expect(win.document.querySelector("h1").textContent).to.equal("/help");
                    embedShows(win, 2);
                });
                next("s2");
                showsNothing().then(() => {
                    expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2"]);
                    expect(server.status).to.equal("completed");
                });
            });
            it("leaves a Step on its page and shows it again when the visitor is back, " + name, () => {
                var server = tour([HERE, "/checkout"]);
                openTour(server);
                shows();
                cy.window().then((win) => embedShows(win));
                swapTo("/help", addressFirst);
                showsNothing();
                swapTo(HERE, addressFirst);
                shows().then(() => expect(server.sent()).to.deep.equal(["claim"]));
            });
            it("ends a guide that ends on leaving, once, " + name, () => {
                var server = tour([HERE, "/checkout"], "end");
                openTour(server);
                shows();
                cy.window().then((win) => embedShows(win));
                swapTo("/help", addressFirst);
                showsNothing();
                swapTo(HERE, addressFirst);
                showsNothing().then(() => {
                    expect(server.sent()).to.deep.equal(["claim", "close:left page"]);
                    expect(server.status).to.equal("closed");
                });
            });
        });
        it("removes the copy of a guide's frame that it kept of an earlier page, also once the guide is completed", () => {
            var server = tour([HERE, null]);
            openTour(server);
            shows();
            cy.window().then((win) => {
                embedShows(win);
                fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
                // such a router keeps the body for the back button
                win.keptBody = win.document.body.cloneNode(true);
            });
            swapTo("/help", true);
            shows().then((win) => embedShows(win, 2));
            next("s2");
            showsNothing().then(() => expect(server.status).to.equal("completed"));
            cy.window().then((win) => {
                win.history.pushState({}, "", HERE);
                win.document.body.replaceWith(win.keptBody);
                expect(win.document.querySelectorAll("#cly-content-iframe"), "the copy").to.have.length(1);
            });
            showsNothing().then(() => expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2"]));
        });
        it("plays a guide over pages that the router shows twice, first its copy of the page and then the new one", () => {
            var server = tour([HERE, "/pricing", "/checkout", "/help"]);
            openTour(server);
            ["/pricing", "/checkout", "/help", null].forEach((page, i) => {
                shows().then((win) => embedShows(win, i + 1));
                swapAgain();
                cy.wait(400);
                shows().then((win) => embedShows(win, i + 1));
                next("s" + (i + 1), page);
            });
            showsNothing().then((win) => {
                expect(server.status).to.equal("completed");
                expect(server.sent()).to.deep.equal(["claim", "progress:s1", "progress:s2", "progress:s3", "progress:s4"]);
                expect(win.loads).to.equal(1);
            });
        });
        it("shows the next Step once the page no longer says that it is loading, and not before", () => {
            var server = tour([HERE, "/pricing"]);
            openTour(server);
            shows().then((win) => embedShows(win));
            // from the new address until the new page is there, also while the router shows its copy of it
            busy("true");
            next("s1", "/pricing");
            showsNothing();
            swapAgain();
            cy.wait(300);
            showsNothing();
            swapAgain();
            busy("false");
            shows().then((win) => {
                expect(win.location.pathname).to.equal("/pricing");
                embedShows(win, 2);
            });
            next("s2");
            showsNothing().then(() => expect(server.status).to.equal("completed"));
        });
        it("shows a Step after 10 seconds on a page that never stops saying that it is loading", () => {
            cy.clock();
            openTour(tour(["/pricing", "/checkout"]));
            busy("true");
            goTo("/pricing");
            cy.tick(9000);
            cy.window().then((win) => expect(frame(win), "within the 10 seconds").to.equal(null));
            cy.tick(2000);
            cy.window().then((win) => expect(frame(win), "after the 10 seconds").to.not.equal(null));
        });
        it("stops bringing a Step back when the page replaces its body on the same address without end", () => {
            var server = tour([HERE, "/checkout"]);
            openTour(server);
            shows();
            var brought = 0;
            cy.window().then((win) => {
                var before = null;
                win.swaps = win.setInterval(() => {
                    if (frame(win) && frame(win) !== before) {
                        brought++;
                    }
                    before = frame(win);
                    var body = win.document.createElement("body");
                    win.document.body.replaceWith(body);
                }, 250);
            });
            cy.wait(6000);
            cy.window().then((win) => {
                win.clearInterval(win.swaps);
                expect(brought, "times the Step was brought back").to.be.within(2, 11);
                expect(frame(win)).to.equal(null);
                expect(server.sent()).to.deep.equal(["claim"]);
            });
        });
        it("goes back to content after it removed a guide's Step", () => {
            cy.clock();
            openTour(tour([HERE, "/checkout"]), {}, { settings: { c: { eg: true, czi: 15 } }, content: {} });
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.tick(1000);
            cy.window().then((win) => embedShows(win));
            cy.tick(9000);
            swapTo("/help", false);
            // the browser reports the change of the page by itself, not on the test's clock
            cy.wait(50);
            cy.tick(31000);
            cy.window().then((win) => {
                expect(frame(win)).to.equal(null);
                expect(contentRequests(win)).to.be.at.least(2);
            });
        });
        it("lets content wait until the guide that went with the old body has ended", () => {
            var server = tour([HERE, null]);
            openTourOnNetwork(server);
            shows().then((win) => {
                embedShows(win);
                win.Countly.content.enterContentZone();
            });
            // the content zone starts 4 seconds after init
            cy.wait(5000);
            swapAgain();
            cy.wait(1000);
            shows().then((win) => {
                expect(frame(win).src, "what shows").to.contain("guideId=");
                expect(server.contentAsked, "content requests").to.equal(0);
                embedShows(win);
                fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
                fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s2" });
                fromEmbed(win, { close: 1 });
            });
            cy.window().should((win) => {
                expect(server.status).to.equal("completed");
                expect(server.contentAsked, "content requests after the guide").to.equal(1);
                expect(frame(win)).to.not.equal(null);
                expect(frame(win).src, "what shows after the guide").to.contain("content-1");
            });
        });
        it("asks for the content that waited once the page the visitor went to is there", () => {
            var server = tour([HERE, "/checkout"]);
            openTourOnNetwork(server);
            shows().then((win) => {
                embedShows(win);
                win.Countly.content.enterContentZone();
            });
            cy.wait(5000);
            busy("true");
            goTo("/help");
            cy.wait(800);
            cy.window().then((win) => {
                expect(frame(win), "while the page loads").to.equal(null);
                expect(server.contentAsked, "content requests while the page loads").to.equal(0);
            });
            swapAgain();
            busy("false");
            shows().then((win) => {
                expect(frame(win).src).to.contain("content-1");
                expect(server.contentAsked).to.equal(1);
            });
        });
        it("lets content wait for the next Step on a page that takes longer than 5 seconds", () => {
            cy.clock();
            var server = tour([HERE, "/pricing"]);
            // the router changes the address once it has the new page
            openTour(server, { guide_navigation_callback: () => {} }, { settings: { c: { eg: true, czi: 15 } }, content: contentAnswer });
            cy.window().then((win) => {
                embedShows(win);
                win.Countly.content.enterContentZone();
            });
            cy.tick(9000);
            busy("true");
            next("s1", "/pricing");
            cy.tick(7000);
            cy.window().then((win) => {
                expect(frame(win), "while the page loads").to.equal(null);
                expect(contentRequests(win), "content requests while the page loads").to.equal(0);
            });
            swapTo("/pricing", false);
            busy("false");
            // the browser reports the change of the page by itself, not on the test's clock
            cy.wait(50);
            cy.tick(1000);
            cy.window().then((win) => {
                expect(frame(win)).to.not.equal(null);
                expect(frame(win).src).to.contain("guideId=");
                expect(contentRequests(win)).to.equal(0);
            });
        });
        it("lets the content of a trigger wait for the page that is loading, also without a guide", () => {
            open({ settings: { c: { jte: ["promo"] } }, content: contentAnswer });
            busy("true");
            cy.window().then((win) => win.Countly.add_event({ key: "promo" }));
            cy.wait(800);
            cy.window().then((win) => expect(contentRequests(win), "content requests while the page loads").to.equal(0));
            swapAgain();
            busy("false");
            shows().then((win) => {
                expect(frame(win).src).to.contain("content-1");
                expect(contentRequests(win)).to.equal(1);
            });
        });
        it("goes on asking for content after it removed content", () => {
            cy.clock();
            var asked = 0;
            // the zone's timer brings it, as the answers of this page come at once and the zone starts its timer after them
            open({ settings: { c: { czi: 15 } }, content: () => (++asked === 2 ? contentAnswer : {}) });
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.tick(25000);
            cy.window().then((win) => expect(frame(win), "the content").to.not.equal(null));
            swapTo("/help", false);
            // the browser reports the change of the page by itself, not on the test's clock
            cy.wait(50);
            cy.tick(31000);
            cy.window().then(() => expect(asked).to.be.at.least(3));
        });
        it("shows a Step again that a refresh of the page took out of a body that stays", () => {
            openTour(tour([HERE, "/checkout"]));
            shows();
            busy("true");
            // a router that changes only what is different in the new page finds no frame there
            cy.window().then((win) => frame(win).remove());
            cy.wait(50);
            busy("false");
            shows();
        });
        it("brings a Step back each time on a page that gets a new body now and then", () => {
            cy.clock();
            openTour(tour([HERE, "/checkout"]));
            cy.tick(1000);
            for (let i = 1; i <= 12; i++) {
                cy.tick(6000);
                swapAgain();
                // the browser reports the change of the page by itself, not on the test's clock
                cy.wait(50);
                cy.tick(500);
                cy.window().then((win) => expect(frame(win), "after new body " + i).to.not.equal(null));
            }
        });
        [["alone", false], ["together with a button of its own", true]].forEach(([how, button]) => it("does not bring back a Step that the page removes " + how + ", and lets the next guide show", () => {
            var server = tour([HERE, "/checkout"]);
            var list = server.list;
            server.list = () => ({ guides: list().guides.concat(guideWithEmbed({ id: "6763a1f0c0ffee0000000009", trigger: { type: "event", eventKey: "other" }, step: { index: 0, id: "s1", content: { id: "c1" } } })) });
            openTour(server);
            shows();
            // long after it opened, as a script or a button of the site's own does
            cy.window().then((win) => {
                win.closeButton = win.document.createElement("button");
                win.document.body.appendChild(win.closeButton);
            });
            cy.wait(2100);
            cy.window().then((win) => {
                frame(win).remove();
                if (button) {
                    win.closeButton.remove();
                }
            });
            cy.wait(500);
            showsNothing().then((win) => {
                expect(server.sent()).to.deep.equal(["claim"]);
                win.Countly.add_event({ key: "other" });
            });
            shows().then((win) => expect(calls(win, "claim")).to.have.length(2));
        }));
        it("removes a frame that the page puts back later", () => {
            openTour(tour([HERE, "/checkout"]));
            shows();
            cy.window().then((win) => {
                win.shown = frame(win);
                win.shown.remove();
            });
            cy.wait(400);
            cy.window().then((win) => win.document.body.appendChild(win.shown));
            showsNothing();
        });
        it("keeps a frame that the page puts back at once", () => {
            var server = tour([HERE, "/checkout"]);
            openTour(server);
            shows();
            cy.window().then((win) => {
                var shown = frame(win);
                shown.remove();
                win.setTimeout(() => win.document.body.appendChild(shown), 30);
                win.shown = shown;
            });
            cy.wait(400);
            cy.window().then((win) => expect(frame(win)).to.equal(win.shown));
        });
        it("asks for no content by itself after the page removed content alone, as with a close button of its own", () => {
            cy.clock();
            var asked = 0;
            open({ settings: { c: { czi: 15 } }, content: () => (++asked === 2 ? contentAnswer : {}) });
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.tick(25000);
            cy.window().then((win) => frame(win).remove());
            cy.wait(50);
            cy.tick(61000);
            cy.window().then((win) => {
                expect(asked).to.equal(2);
                win.Countly.content.refreshContentZone();
            });
            cy.tick(2000);
            cy.window().then(() => expect(asked, "after a refresh").to.equal(3));
        });
        it("keeps content in a page that writes its HTML again", () => {
            open({ settings: { c: {} }, content: contentAnswer, config: { content_whitelist: [SERVER] } });
            cy.window().then((win) => win.Countly.content.enterContentZone());
            cy.window({ timeout: 8000 }).should((win) => expect(frame(win)).to.not.equal(null));
            cy.window().then((win) => {
                win.document.body.innerHTML += "<p>more</p>";
            });
            cy.wait(400);
            cy.window().then((win) => {
                expect(win.document.querySelectorAll("#cly-content-iframe")).to.have.length(1);
                fromEmbed(win, { close: 1 });
                expect(frame(win)).to.equal(null);
            });
        });
        it("leaves a frame with the same ID alone that an older copy of the SDK opened", () => {
            openTour(tour([HERE, "/checkout"]));
            shows().then((win) => {
                embedShows(win);
                fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
                fromEmbed(win, { close: 1 });
                var older = win.document.createElement("iframe");
                older.id = "cly-content-iframe";
                win.document.body.appendChild(older);
                win.older = older;
            });
            cy.wait(300);
            cy.window().then((win) => expect(frame(win)).to.equal(win.older));
        });
    });
});

// Every case of the contract, with what the SDK must do for it. What is expected is written here, not read from the case,
// so a changed case fails; a new case fails until it is added here.
describe("In-App Guides: every case of the contract", () => {
    const RETRIES_KEY = "GUIDES_APP_KEY/cly_guide_retries";

    // the guide of the list samples, always with the embed of the sample that has one
    function shownGuide(extra) {
        return Object.assign({ embed: guideWithEmbed().embed }, JSON.parse(JSON.stringify(answers["list-new"].body.guides[0])), extra || {});
    }

    // a run in progress at a Step, with "End the tour" when the visitor leaves
    function runAt(step) {
        return shownGuide({ status: "in-progress", step: step });
    }

    // opens the page and goes to the page of the Step; the list has the guides once, as they are over after the test
    function openAt(page, guides, calls, config) {
        var asked = 0;
        open({ settings: switchOn, guides: () => ({ guides: asked++ ? [] : guides }), calls: calls, config: config });
        waitForList();
        cy.window().then((win) => win.history.pushState({}, "", page));
    }

    function shows() {
        return cy.window().should((win) => expect(frame(win), "the guide is shown").to.not.equal(null));
    }

    // the answer of a case, as the test page's server gives it
    function answerOf(sample) {
        return { httpStatus: sample.status, body: sample.body };
    }

    // the request has every field of the case's request with its value; the values each site has of its own only have to be there
    function expectRequest(sent, sample, wrong) {
        expect(sent.url).to.equal(SERVER + sample.request.path);
        Object.keys(sample.request.body).forEach((field) => {
            if (field === wrong) {
                return;
            }
            if (["app_key", "device_id", "sdk_version", "resolution", "la"].indexOf(field) !== -1) {
                expect(sent.params[field], field).to.be.a("string").and.not.equal("");
            }
            else {
                expect(sent.params[field], field).to.equal(sample.request.body[field]);
            }
        });
    }

    function expectNothingKept(win) {
        expect(win.localStorage.getItem(RETRIES_KEY), "no call is kept to be sent again").to.equal(null);
    }

    function logged(win, text) {
        return win.guidesRun.logs.some((m) => m.indexOf(text) !== -1);
    }

    // the visitor leaves the page of the Step on the screen: the guide ends and the SDK records it
    function expectLeftPage(step) {
        cy.window().then((win) => win.history.pushState({}, "", "/help"));
        cy.window().should((win) => {
            expect(frame(win)).to.equal(null);
            expect(calls(win, "close")).to.have.length(1);
            expectRequest(calls(win, "close")[0], answers["close-left-page"]);
            var last = guideEvents(win).pop();
            expect(last.key).to.equal("[CLY]_guide_closed");
            expect(last.segmentation).to.deep.equal({ guide_id: GUIDE_ID, step: step, reason: "left page" });
        });
    }

    // on: the Guides switch in the app's settings; asks: whether the request asks for the guides; guides: how many come
    function settingsCase(sample, must) {
        var body = JSON.parse(JSON.stringify(sample.body));
        expect((body.guides || []).length, "guides in the answer").to.equal(must.guides);
        // "SETTINGS" stands for the app's settings
        body.c = { eg: must.on };
        open({ settings: body, guides: { guides: [] }, config: must.asks ? {} : { require_consent: true } });
        cy.window().should((win) => expect(logged(win, "server_config, Config fetched successfully")).to.equal(true));
        cy.wait(200);
        cy.window().then((win) => {
            var sent = win.guidesRun.requests.filter((r) => r.params && r.params.method === "sc");
            expect(sent).to.have.length(1);
            expectRequest(sent[0], sample);
            expect(Object.prototype.hasOwnProperty.call(sent[0].params, "gd")).to.equal(must.asks);
            expect(logged(win, "guides, The guide list has [" + must.guides + "] guides")).to.equal(must.guides > 0);
            expect(guideRequests(win), "no list request of its own").to.have.length(0);
        });
    }

    // page: where the guide is due; claims: how often it is claimed; step: the number of the Step that shows
    function listCase(sample, must) {
        var guides = JSON.parse(JSON.stringify(sample.body.guides)).map((g) => Object.assign({ embed: guideWithEmbed().embed }, g));
        openAt(must.page, guides, contractCalls());
        cy.window().then((win) => expectRequest(guideRequests(win)[0], sample));
        if (!must.step) {
            cy.wait(200);
            cy.window().then((win) => {
                expect(logged(win, "guides, The guide list has [0] guides")).to.equal(true);
                expect(dueLogs(win)).to.deep.equal([]);
            });
            return;
        }
        shows().then((win) => {
            expect(calls(win, "claim")).to.have.length(must.claims);
            embedShows(win, must.step);
        });
        expectLeftPage(must.step);
    }

    function claimCase(sample, must) {
        openAt("/pricing", [shownGuide()], contractCalls({ claim: answerOf(sample) }));
        cy.window().should((win) => {
            expect(calls(win, "claim")).to.have.length(1);
            expect(logged(win, "was not claimed, not showing it")).to.equal(!must.shows);
            expect(frame(win) !== null).to.equal(must.shows);
        });
        cy.window().then((win) => {
            expectRequest(calls(win, "claim")[0], sample, must.wrong);
            expectNothingKept(win);
        });
    }

    // now: where the SDK takes the run to be; goes: the page it goes to when the embed asks to move on
    function progressCase(sample, must) {
        var went = [];
        var step = { s2: answers["list-in-progress"].body.guides[0].step, s3: answers["progress-next-step-no-page"].body.step }[sample.request.body.step] || answers["list-new"].body.guides[0].step;
        openAt(step.page || "/pricing", [runAt(step)], contractCalls({ progress: answerOf(sample) }), { guide_navigation_callback: (page) => {
            went.push(page);
        } });
        shows().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: step.id });
            // the server's answer decides where to go, not the embed
            fromEmbed(win, { guide: "move", guide_id: GUIDE_ID, page: "/embed" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(300);
        cy.window().then((win) => {
            expect(calls(win, "progress")).to.have.length(1);
            expectRequest(calls(win, "progress")[0], sample, must.wrong);
            expect(logged(win, "guides, The guide [" + GUIDE_ID + "] is now [")).to.equal(must.now !== null);
            if (must.now !== null) {
                expect(logged(win, "guides, The guide [" + GUIDE_ID + "] is now " + must.now)).to.equal(true);
            }
            expect(went).to.deep.equal(must.goes);
            expectNothingKept(win);
        });
    }

    function closeCase(sample, must) {
        openAt("/pricing", [runAt(answers["list-new"].body.guides[0].step)], contractCalls({ close: answerOf(sample) }));
        shows().then((win) => {
            if (must.leaves) {
                win.history.pushState({}, "", "/help");
                return;
            }
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.window().should((win) => {
            expect(frame(win)).to.equal(null);
            expect(calls(win, "close")).to.have.length(1);
            expectRequest(calls(win, "close")[0], sample, must.wrong);
            expectNothingKept(win);
        });
    }

    // an action the server does not know: the SDK never asks for it
    function unknownActionCase(sample) {
        openAt("/pricing", [runAt(answers["list-new"].body.guides[0].step)], contractCalls());
        shows().then((win) => fromEmbed(win, { guide: sample.request.path.split("/").pop(), guide_id: GUIDE_ID }));
        cy.wait(200);
        cy.window().then((win) => {
            expect(logged(win, "guides, Ignoring an unknown guide message")).to.equal(true);
            expect(win.guidesRun.requests.filter((r) => r.url === SERVER + sample.request.path)).to.have.length(0);
        });
    }

    // wrong: the field that is wrong or missing in the case's request, which the SDK never sends that way
    const answerCases = {
        "list-switch-off": [listCase, { page: "/pricing", step: null }],
        "settings-switch-off": [settingsCase, { on: false, asks: true, guides: 0 }],
        "claim-switch-off": [claimCase, { shows: false }],
        "progress-switch-off": [progressCase, { now: "[none]", goes: [] }],
        "close-switch-off": [closeCase, {}],
        "settings-guides": [settingsCase, { on: true, asks: true, guides: 1 }],
        "settings-no-flag": [settingsCase, { on: true, asks: false, guides: 0 }],
        "list-new": [listCase, { page: "/pricing", claims: 1, step: 1 }],
        "list-new-embed": [listCase, { page: "/pricing", claims: 1, step: 1 }],
        "claim-claimed": [claimCase, { shows: true }],
        "claim-not-claimed": [claimCase, { shows: false }],
        "progress-next-step": [progressCase, { now: "[in-progress] at Step [1]", goes: ["/checkout"] }],
        "progress-repeated": [progressCase, { now: "[in-progress] at Step [1]", goes: ["/checkout"] }],
        "list-in-progress": [listCase, { page: "/checkout", claims: 0, step: 2 }],
        "progress-next-step-no-page": [progressCase, { now: "[in-progress] at Step [2]", goes: [] }],
        "progress-completed": [progressCase, { now: "[completed]", goes: [] }],
        "progress-completed-repeated": [progressCase, { now: "[completed]", goes: [] }],
        "close-closed": [closeCase, {}],
        "close-repeated": [closeCase, {}],
        "close-left-page": [closeCase, { leaves: true }],
        "progress-run-ended": [progressCase, { now: "[closed]", goes: [] }],
        "error-unknown-action": [unknownActionCase, {}],
        "error-guide-id": [claimCase, { shows: false, wrong: "guide_id" }],
        "error-step": [progressCase, { now: null, goes: [], wrong: "step" }],
        "error-reason": [closeCase, { wrong: "reason" }],
        "error-progress-not-found": [progressCase, { now: null, goes: [], wrong: "guide_id" }],
        "error-close-not-found": [closeCase, { wrong: "guide_id" }],
    };

    // events: what is recorded, in order; calls: the guide calls; links: the links opened; goes: the page the SDK goes to;
    // step: the number of the Step that stays on the screen, null when the guide left it
    const messageCases = {
        "new-run-shows": { events: ["guide_started", "content_shown"], calls: ["claim"], links: [], goes: [], step: 1 },
        "next-same-page": { events: ["content_shown", "guide_engaged", "content_shown"], calls: ["progress:s1"], links: [], goes: [], step: 2 },
        "next-other-page": { events: ["content_shown", "guide_engaged"], calls: ["progress:s2"], links: [], goes: ["/next"], step: null },
        "finish": { events: ["content_shown", "guide_engaged", "guide_completed"], calls: ["progress:s3"], links: [], goes: [], step: null },
        "press-link": { events: ["content_shown", "content_interacted", "guide_engaged", "content_interacted"], calls: [], links: ["https://example.com/help", "https://example.com/help"], goes: [], step: 1 },
        "close": { events: ["content_shown", "guide_engaged", "content_shown", "content_interacted", "guide_closed"], calls: ["progress:s1", "close:closed"], links: [], goes: [], step: null },
    };

    it("has no part this file does not test", () => {
        expect(Object.keys(pageRules)).to.deep.equal(["pageOf", "samePage"]);
        expect(Object.keys(sdkAnswers)).to.deep.equal(["ids", "answers"]);
        expect(Object.keys(bridgeMessages)).to.deep.equal(["ids", "cases"]);
        expect(Object.keys(answerCases).sort()).to.deep.equal(Object.keys(answers).sort());
        expect(Object.keys(messageCases).sort()).to.deep.equal(Object.keys(bridgeMessages.cases).sort());
        expect(bridgeMessages.ids.guide).to.equal(GUIDE_ID);
    });

    Object.keys(answers).forEach((name) => {
        it("server answer " + name, () => {
            expect(answerCases, "what the SDK must do for this case").to.have.property(name);
            answerCases[name][0](answers[name], answerCases[name][1]);
        });
    });

    Object.keys(bridgeMessages.cases).forEach((name) => {
        it("embed messages " + name, () => {
            expect(messageCases, "what the SDK must do for this case").to.have.property(name);
            var must = messageCases[name];
            var embed = bridgeMessages.cases[name].embed;
            var sent = bridgeMessages.cases[name].sent;
            var first = Object.assign({}, answers["list-new"].body.guides[0].step, { index: embed.steps[0].index, id: embed.steps[0].id });
            var went = [];
            var links = [];
            openAt("/pricing", [embed.isNew ? shownGuide() : runAt(first)], contractCalls({ progress: (req) => {
                var done = Number(req.params.step.slice(1));
                return done >= embed.total ? { status: "completed" } : { status: "in-progress", step: Object.assign({}, first, { index: done, id: "s" + (done + 1), page: must.goes[0] || first.page }) };
            } }), { guide_navigation_callback: (page) => {
                went.push(page);
            } });
            shows().then((win) => {
                win.open = (link) => links.push(link);
                sent.forEach((message) => {
                    expect(frame(win), "the embed is there for every message it sends").to.not.equal(null);
                    fromEmbed(win, JSON.parse(JSON.stringify(message)));
                });
                expect(frame(win) !== null).to.equal(must.step !== null);
                // the events arrive as the embed sent them
                var events = guideEvents(win);
                expect(events.map((e) => e.key.replace("[CLY]_", ""))).to.deep.equal(must.events);
                expect(events.map((e) => ({ key: e.key, count: e.count, segmentation: e.segmentation, dur: e.dur || 0 })))
                    .to.deep.equal([].concat.apply([], sent.filter((m) => m.event).map((m) => m.event)).map((e) => ({ key: e.key, count: e.count, segmentation: e.segmentation, dur: e.dur || 0 })));
                expect(links).to.deep.equal(must.links);
            });
            cy.window().should((win) => {
                expect(went).to.deep.equal(must.goes);
                var made = win.guidesRun.requests.filter((r) => r.url.indexOf("/o/sdk/guides/") !== -1);
                expect(made.map((r) => r.url.split("/").pop() + (r.params.step || r.params.reason ? ":" + (r.params.step || r.params.reason) : ""))).to.deep.equal(must.calls);
            });
            if (must.step !== null) {
                // the Step number the SDK records itself is the one of the embed's events
                expectLeftPage(must.step);
            }
        });
    });

    it("sends the requests with the method of the contract, their fields in the form body", () => {
        var sent = {};
        cy.intercept(SERVER + "/**", (req) => {
            var path = new URL(req.url).pathname;
            sent[path] = { method: req.method, search: new URL(req.url).search, type: req.headers["content-type"], fields: new URLSearchParams(req.body) };
            var body = { "/o/sdk": { c: { eg: true } }, "/o/sdk/guides": { guides: [shownGuide()] }, "/o/sdk/guides/claim": answers["claim-claimed"].body, "/o/sdk/guides/close": answers["close-closed"].body, "/o/sdk/guides/progress": answers["progress-next-step"].body }[path];
            req.reply({ statusCode: 200, headers: { "access-control-allow-origin": "*" }, body: body || "" });
        });
        open({ config: { fake_request_handler: null } });
        cy.window().should((win) => expect(logged(win, "guides, The guide list has [1] guides")).to.equal(true));
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        shows().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
        });
        cy.window().should(() => {
            ["list-new", "claim-claimed", "progress-next-step", "close-closed"].forEach((name) => {
                var request = answers[name].request;
                expect(sent, name).to.have.property(request.path);
                expect(sent[request.path].method, name).to.equal(request.method);
                expect(sent[request.path].search, name).to.equal("");
                expect(sent[request.path].type, name).to.contain("application/x-www-form-urlencoded");
                Object.keys(request.body).forEach((field) => expect(sent[request.path].fields.has(field), name + " " + field).to.equal(true));
            });
        });
    });
});

describe("In-App Guides: the consent, the user and content while a guide starts", () => {
    const contentAnswer = { html: SERVER + "/_external/content?id=content-1", geo: { l: { x: 1, y: 2, w: 100, h: 100 }, p: { x: 1, y: 2, w: 100, h: 100 } } };
    const waits = "guides, The guide [" + GUIDE_ID + "] waits until it can show";

    // the contract's guide with its embed, another trigger, and a Step that shows on any page
    function anywhere(trigger, extra) {
        var base = guideWithEmbed(Object.assign({ trigger: trigger }, extra || {}));
        delete base.step.page;
        return base;
    }

    // opens the page with a server whose answers take a moment, unlike the test page's own: settings, guidesOf(user) and
    // delays in ms (settings, claim, close), and answers of guide calls other than the contract's samples. calls are the guide
    // calls it got: "<action> <last sign of the guide's ID> <user>", and content the users it was asked for content for
    function openWithServer(server, config, afterInit) {
        server.calls = [];
        server.content = [];
        cy.intercept("POST", SERVER + "/**", (req) => {
            var path = new URL(req.url).pathname;
            var fields = new URLSearchParams(req.body);
            var user = fields.get("device_id").slice(-1);
            var action = (/\/guides\/([a-z]+)$/.exec(path) || [])[1];
            var name = path === "/o/sdk" && fields.get("method") === "sc" ? "settings" : action;
            var body = { result: "Success" };
            if (name === "settings") {
                server.asked = (server.asked || 0) + 1;
                body = { v: 2, t: 1, c: Object.assign({ eg: true }, server.settings), guides: server.guidesOf(user) };
            }
            else if (path === "/o/sdk/guides") {
                server.lists = (server.lists || 0) + 1;
                body = { guides: server.guidesOf(user) };
            }
            else if (path === "/o/sdk/content") {
                server.content.push(user);
            }
            else if (action) {
                server.calls.push(action + " " + fields.get("guide_id").slice(-1) + " " + user);
                body = contractCalls(server.answers)(action, { params: { step: fields.get("step") } });
                if (server.got) {
                    server.got(action, user);
                }
            }
            var delay = (server.delay || {})[name] || 50;
            req.reply({ statusCode: 200, delay: typeof delay === "function" ? delay(user, server.asked) : delay, headers: { "access-control-allow-origin": "*" }, body: body });
        });
        return open({ config: Object.assign({ fake_request_handler: null }, config || {}), afterInit: afterInit });
    }

    function contentRequests(win) {
        return win.guidesRun.requests.filter((r) => r.params && r.params.method === "queue").length;
    }

    it("shows no guide on a first visit whose behavior settings require consent, until the content consent is given", () => {
        var server = { settings: { cr: true }, guidesOf: () => [anywhere({ type: "app-start" })] };
        openWithServer(server);
        cy.wait(1000);
        cy.window().then((win) => {
            expect(win.Countly.check_consent("content")).to.equal(false);
            expect(server.calls).to.deep.equal([]);
            expect(frame(win)).to.equal(null);
            win.Countly.add_consent("content");
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("shows a guide on a first visit whose behavior settings lift the consent requirement", () => {
        openWithServer({ settings: { cr: false }, guidesOf: () => [anywhere({ type: "app-start" })] }, { require_consent: true });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("does not show the next user a guide that was being claimed for the previous one", () => {
        var server = { delay: { claim: 500 }, guidesOf: (user) => (user === "1" ? [anywhere({ type: "app-start" })] : []) };
        openWithServer(server);
        cy.window().should(() => expect(server.calls).to.deep.equal(["claim 1 1"]));
        cy.window().then((win) => win.Countly.change_id("guides-device-2", false));
        cy.wait(1000);
        cy.window().then((win) => expect(frame(win)).to.equal(null));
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
                cy.window({ timeout: 10000 }).should((win) => expect(frame(win)).to.not.equal(null));
                cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
                cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf(waits) !== -1)).to.equal(true));
                cy.window().then((win) => act(win));
                cy.wait(300);
                cy.window().then((win) => {
                    expect(frame(win)).to.equal(null);
                    expect(calls(win, "claim")).to.have.length(0);
                });
            });
        });
    });
    it("shows no guide of the user who left in offline mode, nor after it", () => {
        open({ settings: switchOn, guides: (req) => ({ guides: req.params.device_id === "guides-device-1" ? [guideWithEmbed({ status: "in-progress" })] : [] }), calls: contractCalls() });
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
    it("asks for no content for the user who left, when it waited for their guide", () => {
        // one event starts a guide and asks for content, while the guide is still being claimed
        var server = { settings: { jte: ["tour"] }, delay: { claim: 1500 }, guidesOf: (user) => (user === "1" ? [anywhere({ type: "event", eventKey: "tour" })] : []) };
        openWithServer(server);
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true));
        cy.window().then((win) => win.Countly.add_event({ key: "tour" }));
        cy.window().should((win) => {
            expect(win.guidesRun.logs.some((m) => m.indexOf("content waits until it ends") !== -1)).to.equal(true);
            expect(frame(win)).to.not.equal(null);
        });
        cy.window().then((win) => win.Countly.change_id("guides-device-2", false));
        cy.wait(500);
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            expect(server.content).to.not.include("1");
        });
    });
    it("starts nothing the previous user asked for before the guide list", () => {
        var server = { delay: { settings: 500 }, guidesOf: () => [anywhere({ type: "manual" }), anywhere({ type: "event", eventKey: "login" }, { id: "6763a1f0c0ffee0000000002" })] };
        openWithServer(server, {}, (Countly) => {
            Countly.content.startGuide(GUIDE_ID);
            Countly.change_id("guides-device-2", false);
            Countly.add_event({ key: "login" });
        });
        cy.window().should(() => expect(server.calls).to.have.length.at.least(1));
        cy.wait(500);
        cy.window().then(() => expect(server.calls).to.deep.equal(["claim 2 2"]));
    });
    it("starts a guide for the next user that the previous one saw in this page load, with consent required too", () => {
        open({ settings: switchOn, guides: { guides: [guide("g-event", { type: "event", eventKey: "signup" })] }, config: { require_consent: true, consents: ["events", "content"] } });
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
    it("does not take the late close of the previous user for the end of the next user's guide", () => {
        var claimed = {};
        var server = {
            delay: { close: 1500 },
            guidesOf: (user) => (user === "1" && claimed[user] ? [] : [guideWithEmbed({ leavePage: "resume", status: claimed[user] ? "in-progress" : "new" })]),
            got: (action, user) => {
                claimed[user] = true;
            }
        };
        openWithServer(server);
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true));
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            embedShows(win);
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
            win.Countly.change_id("guides-device-2", false);
        });
        cy.window().should((win) => {
            expect(server.calls).to.deep.equal(["claim 1 1", "close 1 1", "claim 1 2"]);
            expect(frame(win)).to.not.equal(null);
        });
        cy.wait(2000);
        cy.window().then((win) => {
            embedShows(win);
            win.history.pushState({}, "", "/checkout");
        });
        cy.window().should((win) => expect(frame(win)).to.equal(null));
        cy.window().then((win) => win.history.pushState({}, "", "/pricing"));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("gives the next user their guides when the user changes while a kept call is sent again", () => {
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => win.localStorage.setItem("GUIDES_APP_KEY/cly_guide_retries", JSON.stringify([{ action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" }])));
        open({ keepStorage: true, settings: switchOn, settingsGuides: (req) => (req.params.device_id === "guides-device-2" ? [anywhere({ type: "event", eventKey: "tour" })] : []), calls: contractCalls({ close: "no-answer" }) });
        cy.window().should((win) => expect(calls(win, "close")).to.have.length(1));
        cy.window().then((win) => {
            win.Countly.change_id("guides-device-2", false);
            win.Countly.add_event({ key: "tour" });
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("sends a kept call again under the new ID after a merge", () => {
        var kept = { action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" };
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => {
            win.localStorage.setItem("GUIDES_APP_KEY/cly_guide_retries", JSON.stringify([kept]));
            win.Countly.change_id("guides-device-2", true);
            expect(JSON.parse(win.localStorage.getItem("GUIDES_APP_KEY/cly_guide_retries"))).to.deep.equal([Object.assign({}, kept, { device_id: "guides-device-2" })]);
        });
    });
    it("keeps a call that is sent again until it is answered, so that leaving the page does not lose it", () => {
        var kept = { action: "close", guide_id: GUIDE_ID, extra: { reason: "closed" }, device_id: "guides-device-1" };
        open({ settings: switchOn, guides: { guides: [] }, calls: contractCalls() });
        waitForList();
        cy.window().then((win) => win.localStorage.setItem("GUIDES_APP_KEY/cly_guide_retries", JSON.stringify([kept])));
        open({ keepStorage: true, settings: switchOn, guides: { guides: [] }, calls: contractCalls({ close: "no-answer" }) });
        cy.window().should((win) => expect(calls(win, "close")).to.have.length(1));
        cy.window().then((win) => expect(JSON.parse(win.localStorage.getItem("GUIDES_APP_KEY/cly_guide_retries"))).to.deep.equal([kept]));
    });
    ["default", "none"].forEach((storage) => {
        it("sends a failed close again before the next guide list, storage " + storage, () => {
            var failures = 1;
            open({
                settings: switchOn,
                guides: { guides: [anywhere({ type: "app-start" })] },
                calls: contractCalls({ close: () => (failures-- > 0 ? { httpStatus: 503, body: { result: "Error" } } : answers["close-closed"].body) }),
                config: { storage: storage }
            });
            cy.window().should((win) => expect(frame(win)).to.not.equal(null));
            cy.window().then((win) => {
                embedShows(win);
                fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
                fromEmbed(win, { close: 1 });
            });
            cy.window().should((win) => {
                expect(calls(win, "close")).to.have.length(2);
                expect(guideRequests(win)).to.have.length(2);
            });
            cy.window().then((win) => {
                var requests = win.guidesRun.requests;
                expect(requests.indexOf(calls(win, "close")[1])).to.be.below(requests.indexOf(guideRequests(win)[1]));
                expect(frame(win)).to.equal(null);
            });
        });
    });
    it("does not show a finished guide again when its last progress fails and the SDK stores nothing", () => {
        var status = "new";
        open({
            settings: switchOn,
            guides: () => ({ guides: [anywhere({ type: "app-start" }, { status: status })] }),
            calls: contractCalls({
                claim: () => {
                    status = "in-progress";
                    return answers["claim-claimed"].body;
                },
                progress: { httpStatus: 503, body: { result: "Error" } }
            }),
            config: { storage: "none" }
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            embedShows(win);
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { close: 1 });
        });
        cy.window().should((win) => expect(guideRequests(win)).to.have.length(2));
        cy.wait(200);
        cy.window().then((win) => expect(frame(win)).to.equal(null));
    });
    it("does not take a guide list that was asked for before the last progress was answered", () => {
        var done = false;
        var server = {
            delay: { settings: (user, asked) => (asked > 1 ? 1500 : 50) },
            answers: { progress: answers["progress-completed"].body },
            guidesOf: () => (done ? [] : [anywhere({ type: "app-start" }, { status: server.calls.length ? "in-progress" : "new" })]),
            got: (action) => {
                done = done || action === "progress";
            }
        };
        openWithServer(server, { test_mode: false });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        // the settings are asked for again once the merge is sent
        cy.window().then((win) => win.Countly.change_id("guides-device-2", true));
        cy.window({ timeout: 10000 }).should(() => expect(server.asked).to.equal(2));
        cy.window().then((win) => {
            embedShows(win);
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { close: 1 });
        });
        cy.wait(2500);
        cy.window().then((win) => {
            expect(done).to.equal(true);
            expect(frame(win)).to.equal(null);
        });
    });
    it("starts another guide after a refused claim", () => {
        var other = anywhere({ type: "event", eventKey: "tour" }, { id: "6763a1f0c0ffee0000000002" });
        open({
            settings: switchOn,
            guides: { guides: [anywhere({ type: "app-start" }), other] },
            calls: contractCalls({ claim: (req) => answers[req.params.guide_id === GUIDE_ID ? "claim-not-claimed" : "claim-claimed"].body })
        });
        cy.window().should((win) => expect(calls(win, "claim")).to.have.length(1));
        cy.window().then((win) => {
            expect(frame(win)).to.equal(null);
            win.Countly.add_event({ key: "tour" });
        });
        cy.window().should((win) => {
            expect(calls(win, "claim").map((r) => r.params.guide_id)).to.deep.equal([GUIDE_ID, other.id]);
            expect(frame(win)).to.not.equal(null);
        });
    });
    it("warns about a manual start only when its guide does not start: not while it waits, but when the guides stay off", () => {
        var off = "guides, Guides are off, not starting the guide:[g-manual]";
        var unknown = "guides, No guide with a manual trigger this user may start now has the ID:[";
        var host = fakeHost("wait");
        var guides = new Guides(host);
        guides.start();
        host.fetches[0](false, [guide("g-manual", { type: "manual" })]);
        guides.startManual("g-manual");
        expect(host.shown).to.deep.equal(["g-manual:manual"]);
        expect(host.logs).to.not.include(unknown + "g-manual]");
        guides.startManual("g-unknown");
        expect(host.logs).to.include(unknown + "g-unknown]");
        guides.stop("test");

        var offHost = fakeHost(false);
        var offGuides = new Guides(offHost);
        offHost.mayStartSoon = () => true;
        offGuides.startManual("g-manual");
        expect(offHost.logs).to.not.include(off);
        offGuides.forgetWaitingCalls();
        expect(offHost.logs).to.include(off);
    });
    it("starts the guide of a custom event recorded before the guide list arrived, on the first visit", () => {
        var server = { delay: { settings: 500 }, guidesOf: () => [anywhere({ type: "event", eventKey: "signup" })] };
        openWithServer(server, {}, (Countly) => Countly.add_event({ key: "signup" }));
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("starts the guide of a custom event recorded right after the user changed", () => {
        var server = { delay: { settings: 300 }, guidesOf: () => [anywhere({ type: "event", eventKey: "login" })] };
        openWithServer(server);
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true));
        cy.window().then((win) => {
            win.Countly.change_id("guides-device-2", false);
            win.Countly.add_event({ key: "login" });
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
    });
    it("keeps the first 50 different events recorded before the list, and forgets them when the guides stay off", () => {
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

        var offHost = fakeHost(false);
        var offGuides = new Guides(offHost);
        offHost.mayStartSoon = () => true;
        offGuides.eventRecorded("signup");
        offGuides.forgetWaitingCalls();
        offGuides.start();
        offHost.fetches[0](false, [guide("g-event", { type: "event", eventKey: "signup" })]);
        expect(offHost.shown).to.deep.equal([]);
        offGuides.stop("test");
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
                expect(dueLogs(win)).to.have.length(started);
            });
        });
    });
    it("asks for no guides and shows none on a visit of an AI agent that the site ignores", () => {
        // the test browser looks like one
        open({ settings: switchOn, settingsGuides: [anywhere({ type: "app-start" })], guides: { guides: [anywhere({ type: "app-start" })] }, calls: contractCalls(), config: { ignore_agents: true } });
        cy.wait(1000);
        cy.window().then((win) => {
            expect(win.guidesRun.requests.map((r) => r.url + (r.params.gd ? " with guides" : ""))).to.deep.equal([SERVER + "/o/sdk"]);
            expect(frame(win)).to.equal(null);
        });
    });
    it("asks for no guide list when the site labels the visit right after init on a later page", () => {
        cy.once("window:before:load", (win) => {
            Object.defineProperty(win.navigator, "webdriver", { get: () => false, configurable: true });
            delete win.Cypress;
        });
        var server = { delay: { settings: 300 }, guidesOf: () => [anywhere({ type: "app-start" })] };
        openWithServer(server, { ignore_agents: true, behavior_settings: switchOn }, (Countly) => Countly.set_agent("bot-manager"));
        cy.wait(1200);
        cy.window().then((win) => {
            expect(server.asked, "settings requests").to.equal(1);
            expect(server.lists || 0, "guide list requests").to.equal(0);
            expect(server.calls).to.deep.equal([]);
            expect(frame(win)).to.equal(null);
        });
    });
    it("closes the guide once the site labels the visit as an ignored AI agent's, and starts guides again once the label is gone", () => {
        cy.once("window:before:load", (win) => {
            Object.defineProperty(win.navigator, "webdriver", { get: () => false, configurable: true });
            delete win.Cypress;
        });
        var server = { guidesOf: () => [anywhere({ type: "app-start" }), anywhere({ type: "screen", screen: "/pricing" }, { id: "6763a1f0c0ffee0000000002" })] };
        openWithServer(server, { ignore_agents: true });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            win.Countly.set_agent("bot-manager");
            expect(frame(win)).to.equal(null);
            win.history.pushState({}, "", "/pricing");
        });
        cy.wait(500);
        cy.window().then((win) => {
            expect(server.calls).to.deep.equal(["claim 1 1"]);
            win.Countly.set_agent(null);
        });
        cy.window().should(() => expect(server.calls).to.deep.equal(["claim 1 1", "claim 2 1"]));
    });

    // what another tab of the site stored, as the browser tells this tab
    function fromOtherTab(win, key, value) {
        win.dispatchEvent(new win.StorageEvent("storage", { key: "GUIDES_APP_KEY/" + key, newValue: value, storageArea: win.localStorage }));
    }
    function otherTabChangesUser(win, id, merge) {
        fromOtherTab(win, "cly_handover", JSON.stringify(Object.assign({ at: Date.now(), id: id, t: 0 }, merge ? { m: 1 } : {})));
        fromOtherTab(win, "cly_id", id);
    }
    // a guide of its own for each user, whose frame address names the user
    function guideOf(user, trigger, extra) {
        var own = anywhere(trigger, Object.assign({ id: "6763a1f0c0ffee000000000" + user }, extra || {}));
        own.embed.html += "&user=" + user;
        return own;
    }
    it("shows the next user their own guides when another tab changes the user, after that tab's requests", () => {
        var server = { guidesOf: (user) => [guideOf(user, { type: "manual" }, { status: "in-progress", step: { index: 1, id: "s2", content: { id: "c2" }, page: "/checkout" } })] };
        openWithServer(server, { test_mode: false });
        cy.window().should((win) => expect(win.guidesRun.logs.some((m) => m.indexOf("guides, The guide list has [1] guides") !== -1)).to.equal(true));
        cy.window().then((win) => {
            otherTabChangesUser(win, "guides-device-2");
            win.history.pushState({}, "", "/checkout");
        });
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            expect(win.Countly.get_device_id()).to.equal("guides-device-2");
            expect(frame(win).src).to.contain("&user=2");
            expect(win.guidesRun.logs.some((m) => m.indexOf("guides, Waits until the device ID change is sent") !== -1), "the list waits for the other tab").to.equal(true);
        });
    });
    [["is on the screen", 50], ["is being claimed", 800]].forEach(([state, claim]) => {
        it("does not show the next user a guide that " + state + " when another tab changes the user", () => {
            var server = { delay: { claim: claim }, guidesOf: (user) => (user === "1" ? [guideOf(user, { type: "app-start" })] : []) };
            openWithServer(server);
            cy.window().should((win) => {
                expect(server.calls).to.deep.equal(["claim 1 1"]);
                expect(frame(win) !== null).to.equal(claim === 50);
            });
            cy.window().then((win) => {
                otherTabChangesUser(win, "guides-device-2");
                expect(frame(win)).to.equal(null);
            });
            cy.wait(1200);
            cy.window().then((win) => {
                expect(frame(win)).to.equal(null);
                expect(server.calls).to.deep.equal(["claim 1 1"]);
            });
        });
    });
    it("keeps the guide on the screen when another tab gives the same user a new ID, and closes it under that ID", () => {
        var server = { guidesOf: (user) => (user === "1" ? [guideOf(user, { type: "app-start" })] : []) };
        openWithServer(server);
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            var shown = frame(win);
            otherTabChangesUser(win, "guides-device-2", true);
            expect(frame(win)).to.equal(shown);
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
        });
        cy.window().should(() => expect(server.calls).to.deep.equal(["claim 1 1", "close 1 2"]));
    });
    it("stops the guides when the visitor opts out in another tab, and starts them again when they opt in there", () => {
        var server = { guidesOf: () => [anywhere({ type: "app-start" }), anywhere({ type: "screen", screen: "/pricing" }, { id: "6763a1f0c0ffee0000000002" })] };
        openWithServer(server);
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromOtherTab(win, "cly_ignore", "true");
            expect(frame(win)).to.equal(null);
            win.history.pushState({}, "", "/pricing");
        });
        cy.wait(500);
        cy.window().then((win) => {
            expect(server.calls).to.deep.equal(["claim 1 1"]);
            fromOtherTab(win, "cly_ignore", "false");
        });
        cy.window().should(() => expect(server.calls).to.deep.equal(["claim 1 1", "claim 2 1"]));
    });
    [
        ["set_id", (Countly) => Countly.set_id("guides-device-2")],
        ["change_id without merge", (Countly) => Countly.change_id("guides-device-2", false)],
        ["offline mode that ends with their ID", (Countly) => {
            Countly.enable_offline_mode();
            Countly.disable_offline_mode("guides-device-2");
        }],
    ].forEach(([name, change]) => {
        it("shows the guides of a user who is set right after init on a later visit, with " + name, () => {
            // on a later visit the Guides switch is known at init, and the first user's settings answer comes first
            var server = { delay: { settings: (user) => (user === "1" ? 100 : 500) }, guidesOf: (user) => (user === "2" ? [anywhere({ type: "app-start" })] : []) };
            openWithServer(server, { behavior_settings: switchOn }, change);
            cy.window().should((win) => {
                expect(server.calls).to.deep.equal(["claim 1 2"]);
                expect(frame(win)).to.not.equal(null);
            });
        });
    });
    it("asks for content once per interval after a guide that was on the screen when the content zone started", () => {
        cy.clock();
        open({ settings: { c: { eg: true, czi: 15 } }, settingsGuides: [anywhere({ type: "app-start" })], guides: { guides: [] }, calls: contractCalls(), content: {} });
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.tick(1000);
        cy.window().then((win) => embedShows(win));
        cy.tick(9000);
        cy.window().then((win) => {
            expect(frame(win)).to.not.equal(null);
            expect(contentRequests(win)).to.equal(0);
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            fromEmbed(win, { close: 1 });
            // the request that waited for the guide
            expect(contentRequests(win)).to.equal(1);
        });
        cy.tick(150000);
        cy.window().then((win) => expect(contentRequests(win)).to.equal(11));
    });
    it("lets a guide wait for the content request on its way, also when a trigger asked for content meanwhile", () => {
        var requests = 0;
        open({
            settings: { c: { eg: true, jte: ["promo"] } },
            guides: { guides: [anywhere({ type: "event", eventKey: "tour" })] },
            calls: contractCalls(),
            content: () => (++requests === 1 ? "no-answer" : {}),
            config: { request_timeout_duration: 3 }
        });
        waitForList();
        cy.window().then((win) => win.Countly.content.enterContentZone());
        cy.window({ timeout: 10000 }).should(() => expect(requests).to.equal(1));
        cy.window().then((win) => win.Countly.add_event({ key: "promo" }));
        cy.wait(500);
        cy.window().then((win) => {
            expect(requests, "requests at a time").to.equal(1);
            win.Countly.add_event({ key: "tour" });
            expect(calls(win, "claim")).to.have.length(0);
        });
        cy.window({ timeout: 8000 }).should((win) => expect(calls(win, "claim")).to.have.length(1));
    });
    it("asks for no more content while a guide waits, so that content that never answers does not hold it back", () => {
        cy.clock();
        open({ settings: { c: { eg: true, czi: 15 } }, guides: { guides: [anywhere({ type: "event", eventKey: "tour" })] }, calls: contractCalls(), content: "no-answer", config: { request_timeout_duration: 20 } });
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
    it("waits for the page's body, and blocks nothing until then", () => {
        cy.once("window:before:load", (win) => {
            var body = Object.getOwnPropertyDescriptor(win.Document.prototype, "body");
            Object.defineProperty(win.document, "body", { configurable: true, get: () => (win.bodyParsed ? body.get.call(win.document) : null) });
        });
        open({ settings: switchOn, guides: { guides: [anywhere({ type: "app-start" })] }, calls: contractCalls() });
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
    [
        ["language", (win) => Object.defineProperty(win.navigator, "language", { value: "", configurable: true }), "la", "resolution"],
        ["screen size", (win) => {
            ["width", "height"].forEach((name) => Object.defineProperty(win.screen, name, { value: 0, configurable: true }));
            ["innerWidth", "innerHeight"].forEach((name) => Object.defineProperty(win, name, { value: 0, configurable: true }));
        }, "resolution", "la"],
    ].forEach(([what, hide, missing, sent]) => {
        it("starts in a browser that gives no " + what + ", and leaves it out of the requests", () => {
            cy.once("window:before:load", hide);
            open({ settings: switchOn, guides: { guides: [] } });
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
    it("sends the fields of every request with the guide list and each guide call", () => {
        showNewGuide();
        cy.window().should((win) => expect(frame(win)).to.not.equal(null));
        cy.window().then((win) => {
            fromEmbed(win, { guide: "progress", guide_id: GUIDE_ID, step: "s1" });
            fromEmbed(win, { guide: "close", guide_id: GUIDE_ID, reason: "closed" });
            [guideRequests(win)[0], calls(win, "claim")[0], calls(win, "progress")[0], calls(win, "close")[0]].forEach((request) => {
                expect(request.params, request.url).to.include.all.keys("app_key", "device_id", "sdk_name", "sdk_version", "t", "av", "timestamp", "hour", "dow", "tz");
            });
        });
    });
});
