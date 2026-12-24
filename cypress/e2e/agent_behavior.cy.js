/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

const fixture = "./cypress/fixtures/agent_behavior.html";
const server = "https://your.domain.count.ly";

/**
 * Sends a command to the browser through its debugging protocol, as an agent that drives the browser does, once the
 * commands queued before it ran
 * @param {string} command - the protocol command
 * @param {Object} params - its parameters
 * @returns {Cypress.Chainable} a chain that goes on once the browser answered
 */
function cdp(command, params) {
    return cy.then(() => Cypress.automation("remote:debugger:protocol", { command: command, params: params || {} }));
}

/**
 * The middle of an element of the page under test, in the coordinates of the browser window, which shows that page in
 * a frame, scaled
 * @param {Window} win - the page's window
 * @param {string} selector - the element
 * @returns {{x: number, y: number}} the point
 */
function pointOf(win, selector) {
    var box = win.document.querySelector(selector).getBoundingClientRect();
    var frame = window.top.document.querySelector("iframe.aut-iframe").getBoundingClientRect();
    var scale = frame.width / win.innerWidth;
    return { x: frame.left + (box.left + box.width / 2) * scale, y: frame.top + (box.top + box.height / 2) * scale };
}

/**
 * Clicks an element with a mouse button press and release and no pointer movement, as an agent does
 * @param {string} selector - the element
 * @param {string=} pointerType - "mouse" when left out, or "pen"
 */
function agentClick(selector, pointerType) {
    cy.window().then((win) => {
        var point = pointOf(win, selector);
        var press = { x: point.x, y: point.y, button: "left", clickCount: 1, pointerType: pointerType || "mouse" };
        cdp("Input.dispatchMouseEvent", Object.assign({ type: "mousePressed" }, press));
        cdp("Input.dispatchMouseEvent", Object.assign({ type: "mouseReleased" }, press));
    });
}

/**
 * Moves the mouse to an element in steps, as a person does
 * @param {string} selector - the element
 */
function personMoveTo(selector) {
    cy.window().then((win) => {
        var point = pointOf(win, selector);
        [-30, -20, -10, 0].forEach((offset) => cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + offset, y: point.y + offset }));
    });
}

/**
 * Presses and releases a key
 * @param {string} key - the key, such as "Tab"
 * @param {number} code - its Windows virtual key code
 */
function pressKey(key, code) {
    cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: key, code: key, windowsVirtualKeyCode: code });
    cdp("Input.dispatchKeyEvent", { type: "keyUp", key: key, code: key, windowsVirtualKeyCode: code });
}

/**
 * Inserts text into the focused field in one piece, without keys, as an agent does
 * @param {string} text - the text
 */
function agentText(text) {
    cdp("Input.insertText", { text: text });
}

/**
 * What an agent does on the sign-up form: three clicks at three places and text without keys
 */
function agentFillsForm() {
    agentClick("#name");
    agentText("Ada Lovelace");
    agentClick("#email");
    agentText("ada@example.com");
    agentClick("#submit");
}

/**
 * Records an event in the page and gives the metrics of the request that sent it
 * @param {string} key - the event key
 * @returns {Cypress.Chainable<Object>} the request's metrics
 */
function sentMetrics(key) {
    cy.window().then((win) => win.Countly.add_event({ key: key }));
    var found = (win) => win.sentRequests.find((params) => params.events && JSON.parse(params.events).some((e) => e.key === key));
    return cy.window({ timeout: 10000 }).should((win) => {
        expect(found(win), "the request with event " + key).to.exist;
    }).then((win) => JSON.parse(found(win).metrics));
}

/**
 * A stand-in for a page's window that hands the watch's listeners events of any shape, such as the ones a screen
 * reader, autofill or a paste make, which the debugging protocol cannot
 * @param {Object=} overrides - window properties to replace
 * @returns {Object} the window, a fire(type, props) that calls the listeners with an event the browser made, a
 * fireEvent(type, event) that calls them with the given object, and listening() that counts them
 */
function fakePage(overrides) {
    var listeners = {};
    var doc = {
        visibilityState: "visible",
        addEventListener: (type, listener) => {
            (listeners[type] = listeners[type] || []).push(listener);
        },
        removeEventListener: (type, listener) => {
            listeners[type] = (listeners[type] || []).filter((l) => l !== listener);
        }
    };
    var win = Object.assign({ document: doc, navigator: { maxTouchPoints: 0 }, PointerEvent: function() {}, matchMedia: () => ({ matches: false }) }, overrides || {});
    if (!overrides || !Object.prototype.hasOwnProperty.call(overrides, "parent")) {
        win.parent = win;
    }
    return {
        win: win,
        doc: doc,
        fire: (type, props) => (listeners[type] || []).slice().forEach((l) => l(Object.assign({ isTrusted: true, type: type }, props))),
        fireEvent: (type, event) => (listeners[type] || []).slice().forEach((l) => l(event)),
        listening: () => Object.keys(listeners).reduce((sum, type) => sum + listeners[type].length, 0)
    };
}

/**
 * A mouse click without pointer movement at a point of a fake page
 * @param {Object} page - what fakePage gave
 * @param {number} x - horizontal position
 * @param {number} y - vertical position
 */
function fakeClick(page, x, y) {
    page.fire("pointerdown", { pointerType: "mouse" });
    page.fire("click", { pointerType: "mouse", detail: 1, clientX: x, clientY: y });
}

/**
 * Three mouse clicks at three places of a fake page
 * @param {Object} page - what fakePage gave
 */
function fakeClicks(page) {
    fakeClick(page, 50, 40);
    fakeClick(page, 350, 220);
    fakeClick(page, 120, 310);
}

/**
 * Text that arrived in one piece without a key on a fake page
 * @param {Object} page - what fakePage gave
 * @param {Object=} props - event properties to replace
 */
function fakeText(page, props) {
    page.fire("input", Object.assign({ inputType: "insertText", data: "Ada Lovelace", isComposing: false }, props || {}));
}

/**
 * Watches a fake page
 * @param {Object} page - what fakePage gave
 * @returns {{stop: Function|null, hits: Function}} the watch's stop and how many times it found the behavior
 */
function watch(page) {
    var hits = 0;
    var stop = Countly._internals.watchAgentBehavior(page.win, () => hits++);
    return { stop: stop, hits: () => hits };
}

// the input comes through the browser's debugging protocol, which only Chromium browsers offer
describe("Agent behavior, in the page", { browser: "!firefox" }, () => {
    afterEach(() => {
        cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    });

    it("Sends sb on the network once software clicks three places without moving the pointer and types without keys", () => {
        var agents = [];
        cy.intercept(server + "/**", (req) => {
            var query = new URL(req.url).searchParams;
            var body = new URLSearchParams(typeof req.body === "string" ? req.body : "");
            var metrics = query.get("metrics") || body.get("metrics");
            var events = query.get("events") || body.get("events") || "";
            if (metrics && events.indexOf("after_form") !== -1) {
                agents.push(JSON.parse(metrics)._agent);
            }
            req.reply({ result: "Success" });
        });
        cy.visit(fixture + "?top=1&net=1");
        cy.window().then((win) => win.Countly.add_event({ key: "before_form" }));
        agentFillsForm();
        cy.window().then((win) => win.Countly.add_event({ key: "after_form" }));
        cy.wrap(agents, { timeout: 10000 }).should("have.length.at.least", 1).then(() => {
            expect(agents[0]).to.equal("sb");
        });
    });

    it("Sends sb after the automation evidence and before the site's label", () => {
        cy.visit(fixture + "?top=1&evidence=1");
        sentMetrics("before_form").then((metrics) => expect(metrics._agent, "before").to.equal(hp.agentEvidence()));
        agentFillsForm();
        cy.window().then((win) => win.Countly.set_agent("bot-manager"));
        sentMetrics("after_form").then((metrics) => expect(metrics._agent, "after").to.equal(hp.agentEvidence() + ",sb,d:bot-manager"));
    });

    it("Sends nothing for a visitor who did nothing", () => {
        cy.visit(fixture + "?top=1");
        sentMetrics("idle").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a person who moves the mouse", () => {
        cy.visit(fixture + "?top=1");
        personMoveTo("#name");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a visitor who pressed a key, as keyboard and screen reader users do", () => {
        cy.visit(fixture + "?top=1");
        pressKey("Tab", 9);
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags text composed with an input method, as voice input and IME users make it", () => {
        cy.visit(fixture + "?top=1");
        agentClick("#name");
        cdp("Input.imeSetComposition", { text: "ada", selectionStart: 3, selectionEnd: 3 });
        agentText("Ada Lovelace");
        agentClick("#email");
        agentClick("#submit");
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a touch device", () => {
        cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        cy.visit(fixture + "?top=1");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a pen", () => {
        cy.visit(fixture + "?top=1");
        agentClick("#name", "pen");
        agentText("Ada Lovelace");
        agentClick("#email", "pen");
        agentClick("#submit", "pen");
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags clicks on one spot, as a resting pointer makes them", () => {
        cy.visit(fixture + "?top=1");
        agentClick("#submit");
        agentClick("#submit");
        agentClick("#submit");
        agentClick("#name");
        agentText("Ada Lovelace");
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags clicks without typed text, or typed text without enough clicks", () => {
        cy.visit(fixture + "?top=1");
        agentClick("#name");
        agentClick("#email");
        agentClick("#submit");
        agentClick("#name");
        sentMetrics("clicks_only").then((metrics) => expect(metrics, "clicks only").to.not.have.property("_agent"));
        cy.visit(fixture + "?top=1");
        agentClick("#name");
        agentText("Ada Lovelace");
        agentClick("#email");
        agentText("ada@example.com");
        sentMetrics("two_clicks").then((metrics) => expect(metrics, "two clicks").to.not.have.property("_agent"));
    });

    it("Never flags events the page's scripts or extensions make, as password managers and the test runner do", () => {
        cy.visit(fixture + "?top=1");
        cy.get("#name").click().type("Ada");
        cy.window().then((win) => {
            var email = win.document.querySelector("#email");
            email.value = "ada@example.com";
            email.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText", data: "ada@example.com" }));
        });
        agentClick("#name");
        agentClick("#email");
        agentClick("#submit");
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a page in the background", () => {
        cy.visit(fixture + "?top=1&hidden=1");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Never flags a page in a frame", () => {
        cy.visit(fixture);
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Watches nothing without the agent_behavior option", () => {
        cy.visit(fixture + "?top=1&behavior=0");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Sends no sb with agent_signals off", () => {
        cy.visit(fixture + "?top=1&ags=0");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Watches only once the sessions consent is given too", () => {
        cy.visit(fixture + "?top=1&consent=1");
        cy.window().then((win) => win.Countly.add_consent(["events", "clicks"]));
        agentFillsForm();
        sentMetrics("without_sessions").then((metrics) => expect(metrics, "without the sessions consent").to.not.have.property("_agent"));
        cy.window().then((win) => win.Countly.add_consent(["sessions"]));
        sentMetrics("sessions_given").then((metrics) => expect(metrics, "input before the consent").to.not.have.property("_agent"));
        agentFillsForm();
        sentMetrics("with_sessions").then((metrics) => expect(metrics._agent, "input after it").to.equal("sb"));
    });

    it("Watches nothing without the clicks consent", () => {
        cy.visit(fixture + "?top=1&consent=1");
        cy.window().then((win) => win.Countly.add_consent(["events", "sessions"]));
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Starts watching when the clicks consent is given later", () => {
        cy.visit(fixture + "?top=1&consent=1");
        cy.window().then((win) => win.Countly.add_consent(["events", "sessions"]));
        sentMetrics("before_clicks").then((metrics) => expect(metrics, "before").to.not.have.property("_agent"));
        cy.window().then((win) => win.Countly.add_consent(["clicks"]));
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics._agent, "after").to.equal("sb"));
    });

    it("Withdraws sb when the clicks consent is removed", () => {
        cy.visit(fixture + "?top=1&consent=1");
        cy.window().then((win) => win.Countly.add_consent(["events", "sessions", "clicks"]));
        agentFillsForm();
        sentMetrics("with_clicks").then((metrics) => expect(metrics._agent, "with the clicks consent").to.equal("sb"));
        cy.window().then((win) => win.Countly.remove_consent(["clicks"]));
        sentMetrics("without_clicks").then((metrics) => expect(metrics, "after it was removed").to.not.have.property("_agent"));
    });

    it("Watches when the agb behavior settings key turns it on", () => {
        cy.visit(fixture + "?top=1&behavior=0&agb=1");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics._agent).to.equal("sb"));
    });

    it("Watches nothing when the agb behavior settings key turns it off, whatever the init option says", () => {
        cy.visit(fixture + "?top=1&agb=0");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Follows agb from the server's answer", () => {
        cy.visit(fixture + "?top=1&behavior=0&scagb=1");
        agentFillsForm();
        sentMetrics("turned_on").then((metrics) => expect(metrics._agent, "turned on").to.equal("sb"));
        cy.visit(fixture + "?top=1&scagb=0");
        agentFillsForm();
        sentMetrics("turned_off").then((metrics) => expect(metrics, "turned off").to.not.have.property("_agent"));
    });

    it("Starts watching when the server stops requiring consent", () => {
        cy.visit(fixture + "?top=1&consent=1&sccr=0");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics._agent).to.equal("sb"));
    });

    it("Does not watch again on a page whose input showed a person", () => {
        cy.visit(fixture + "?top=1&consent=1");
        cy.window().then((win) => win.Countly.add_consent(["events", "sessions", "clicks"]));
        personMoveTo("#name");
        cy.window().then((win) => {
            win.Countly.remove_consent(["clicks"]);
            win.Countly.add_consent(["clicks"]);
        });
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics).to.not.have.property("_agent"));
    });

    it("Drops the page's unsent requests once the site labels the visit an ignored agent's", () => {
        cy.visit(fixture + "?top=1&iga=1&offline=1");
        cy.window().then((win) => {
            win.Countly.begin_session();
            win.Countly.add_event({ key: "before_label" });
            win.Countly._internals.sendEventsForced();
            win.Countly.set_agent("bot-manager");
            win.Countly.disable_offline_mode("person-device");
        });
        cy.wait(1500);
        cy.window().then((win) => {
            var sent = win.sentRequests.filter((params) => params.begin_session || (params.events && params.events.indexOf("before_label") !== -1));
            expect(sent, "requests queued before the label").to.eql([]);
        });
    });

    it("Keeps sending a suspected agent's requests with ignore_agents on", () => {
        cy.visit(fixture + "?top=1&iga=1");
        agentFillsForm();
        sentMetrics("after_form").then((metrics) => expect(metrics._agent).to.equal("sb"));
    });
});

describe("Agent behavior, the rule", () => {
    beforeEach(() => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: hp.appKey, url: server, test_mode: true });
        });
    });

    it("Finds three clicks at three places with no pointer movement and text without keys, in any order, once", () => {
        var page = fakePage();
        var w = watch(page);
        expect(w.stop).to.be.a("function");
        fakeClicks(page);
        expect(w.hits(), "clicks only").to.equal(0);
        fakeText(page);
        expect(w.hits(), "with the text").to.equal(1);
        expect(page.listening(), "listeners left").to.equal(0);
        fakeClicks(page);
        fakeText(page);
        expect(w.hits(), "later input").to.equal(1);

        var textFirst = fakePage();
        var w2 = watch(textFirst);
        fakeText(textFirst);
        fakeClicks(textFirst);
        expect(w2.hits(), "text first").to.equal(1);
    });

    it("Never flags clicks with no pointer type, as keyboard and screen reader activations make them", () => {
        [{ pointerType: "", detail: 0 }, { pointerType: "", detail: 1 }, { pointerType: "mouse", detail: 0 }, { detail: 1 }].forEach((shape) => {
            var page = fakePage();
            var w = watch(page);
            [[50, 40], [350, 220], [120, 310]].forEach((p) => page.fire("click", Object.assign({ clientX: p[0], clientY: p[1] }, shape)));
            fakeText(page);
            expect(w.hits(), JSON.stringify(shape)).to.equal(0);
        });
    });

    it("Never flags text from autofill, a password manager, paste, drop, voice input or an input method", () => {
        var fills = {
            "browser autofill": { inputType: undefined, data: undefined },
            "replacement text": { inputType: "insertReplacementText", data: null },
            "a paste": { inputType: "insertFromPaste", data: null },
            "a drop": { inputType: "insertFromDrop", data: null },
            "an input method": { inputType: "insertCompositionText" },
            "text while composing": { isComposing: true },
            "an extension's fill": { isTrusted: false },
            "one character": { data: "a" }
        };
        Object.keys(fills).forEach((name) => {
            var page = fakePage();
            var w = watch(page);
            fakeClicks(page);
            fakeText(page, fills[name]);
            expect(w.hits(), name).to.equal(0);
        });
    });

    it("Stops for good at the first sign of a person's device", () => {
        var signs = {
            "mouse movement": ["mousemove", {}],
            "pointer movement": ["pointermove", { pointerType: "mouse" }],
            "a key": ["keydown", { key: "Tab" }],
            "a touch": ["touchstart", {}],
            "a touch pointer": ["pointerdown", { pointerType: "touch" }],
            "a pen": ["pointerdown", { pointerType: "pen" }],
            "a composition": ["compositionstart", {}]
        };
        Object.keys(signs).forEach((name) => {
            var page = fakePage();
            var w = watch(page);
            fakeClick(page, 50, 40);
            page.fire(signs[name][0], signs[name][1]);
            expect(page.listening(), name + " ends the watch").to.equal(0);
            fakeClick(page, 350, 220);
            fakeClick(page, 120, 310);
            fakeText(page);
            expect(w.hits(), name).to.equal(0);
        });
        var page = fakePage();
        var w = watch(page);
        page.fire("mousemove", { isTrusted: false });
        fakeClicks(page);
        fakeText(page);
        expect(w.hits(), "movement a script made").to.equal(1);
    });

    it("Counts nothing while the page is in the background", () => {
        var page = fakePage();
        var w = watch(page);
        page.doc.visibilityState = "hidden";
        fakeClicks(page);
        fakeText(page);
        page.doc.visibilityState = "visible";
        fakeClick(page, 50, 40);
        fakeText(page);
        expect(w.hits()).to.equal(0);
    });

    it("Watches no page in a frame, on a touch device or with a coarse pointer, or without pointer events", () => {
        var pages = {
            "a frame": fakePage({ parent: {} }),
            "touch points": fakePage({ navigator: { maxTouchPoints: 1 } }),
            "a coarse pointer": fakePage({ matchMedia: (query) => ({ matches: query === "(any-pointer: coarse)" }) }),
            "no pointer events": fakePage({ PointerEvent: undefined }),
            "no navigator": fakePage({ navigator: undefined }),
            "no document": fakePage({ document: undefined })
        };
        Object.keys(pages).forEach((name) => {
            expect(watch(pages[name]).stop, name).to.equal(null);
            expect(pages[name].listening(), name).to.equal(0);
        });
        expect(Countly._internals.watchAgentBehavior(null, () => {}), "no window").to.equal(null);
    });

    it("Never throws, also when the page's objects throw", () => {
        var throwing = fakePage({ matchMedia: () => {
            throw new Error("blocked");
        } });
        expect(watch(throwing).stop, "matchMedia throws").to.equal(null);
        var page = fakePage();
        var w = watch(page);
        var click = { isTrusted: true, pointerType: "mouse", detail: 1 };
        Object.defineProperty(click, "clientX", { get: () => {
            throw new Error("blocked");
        } });
        expect(() => page.fireEvent("click", click), "a click whose position throws").to.not.throw();
        expect(page.listening(), "the watch ends").to.equal(0);
        expect(w.hits()).to.equal(0);
    });

    it("Removes every listener when stopped, and stopping twice is harmless", () => {
        var page = fakePage();
        var w = watch(page);
        expect(page.listening()).to.equal(8);
        w.stop();
        w.stop();
        expect(page.listening()).to.equal(0);
        fakeClicks(page);
        fakeText(page);
        expect(w.hits()).to.equal(0);
    });
});
