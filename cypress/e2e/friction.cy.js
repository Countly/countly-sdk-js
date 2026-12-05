var hp = require("../support/helper");

const PAGE = "./cypress/fixtures/friction.html";
const VIEW = "/cypress/fixtures/friction.html";
const TYPES = ["rage_click", "dead_click", "error_click"];

/**
 * The stored items of one queue: what tabs left in localStorage, then what this tab keeps in sessionStorage
 * @param {String} key - storage key of the queue
 * @returns {Array} the stored items
 */
function stored(key) {
    var left = JSON.parse(window.localStorage.getItem(key) || "[]");
    var own = JSON.parse(window.sessionStorage.getItem(key) || "[]");
    return [].concat(Array.isArray(left) ? left : [], Array.isArray(own) ? own : []);
}

/**
 * The friction signals recorded so far: the "[CLY]_action" events of the three signal types, from the stored requests
 * and the event queue, oldest first
 * @returns {Array} events
 */
function signals() {
    var events = [];
    stored(hp.appKey + "/cly_queue").forEach((request) => {
        if (request.events) {
            events = events.concat(JSON.parse(request.events));
        }
    });
    return events.concat(stored(hp.appKey + "/cly_event")).filter((event) => event.key === "[CLY]_action" && event.segmentation && TYPES.indexOf(event.segmentation.type) !== -1);
}

/**
 * The signals in a short form for exact comparisons: "type element"
 * @returns {Array} strings such as "rage_click div#plain.area"
 */
function brief() {
    return signals().map((event) => event.segmentation.type + " " + event.segmentation.el);
}

/**
 * The crash reports waiting to be sent
 * @returns {Array} crash objects, oldest first
 */
function crashes() {
    return stored(hp.appKey + "/cly_queue").filter((request) => request.crash).map((request) => JSON.parse(request.crash));
}

/**
 * Waits until the short form of the recorded signals is exactly the expected list
 * @param {Array} expected - strings such as "rage_click div#plain.area", in the order they were recorded
 * @returns {Cypress.Chainable} a chain that goes on once the list matches
 */
function waitForBrief(expected) {
    return cy.window({ timeout: hp.lWait }).should(() => {
        expect(brief()).to.deep.equal(expected);
    });
}

/**
 * Opens the test page after the SDK of the previous test was halted and the storage cleared
 * @param {String=} query - query string of the page, such as "?consent=1"
 */
function open(query) {
    hp.haltAndClearStorage(() => {
        cy.visit(PAGE + (query || ""));
    });
    cy.window().should((win) => {
        expect(win.Countly && win.Countly.i, "the SDK is initialized").to.be.ok;
    });
}

/**
 * Clicks an element of the page the given number of times at once, with dispatched click events
 * @param {String} id - id of the element
 * @param {Number} times - how many clicks
 * @param {Object=} options - more MouseEvent options; "step" moves each next click that many pixels to the right
 */
function click(id, times, options) {
    cy.window().then((win) => {
        var element = win.document.getElementById(id);
        var box = element.getBoundingClientRect();
        var step = (options && options.step) || 0;
        for (var i = 0; i < times; i++) {
            element.dispatchEvent(new win.MouseEvent("click", Object.assign({ bubbles: true, cancelable: true, view: win, button: 0, clientX: box.left + 5 + i * step, clientY: box.top + 5 }, options)));
        }
    });
}

describe("Friction signals", () => {
    beforeEach(() => {
        // the page's own errors are what error clicks are about
        cy.on("uncaught:exception", () => false);
    });

    it("records one rage click for 4 or more clicks within 1 s and 30 px, with the burst size and the element, once even when track_friction is called twice", () => {
        open("?twice=1");
        click("plain", 6);
        waitForBrief(["rage_click div#plain.area"]);
        cy.window().then((win) => {
            var box = win.document.getElementById("plain").getBoundingClientRect();
            var event = signals()[0];
            expect(event.count).to.equal(1);
            expect(event.segmentation.width).to.be.above(0);
            expect(event.segmentation.height).to.be.above(0);
            expect(event.segmentation).to.deep.equal({
                type: "rage_click",
                x: Math.round(box.left + win.scrollX + 5),
                y: Math.round(box.top + win.scrollY + 5),
                width: event.segmentation.width,
                height: event.segmentation.height,
                view: VIEW,
                tag: "div",
                el: "div#plain.area",
                clicks: 6,
                domain: win.location.hostname
            });
        });
    });

    it("records no rage click for clicks more than 30 px apart or for 3 quick clicks, then one for a real burst", () => {
        open();
        click("plain", 4, { step: 40 });
        click("other", 3);
        click("third", 4);
        waitForBrief(["rage_click div#third.area"]);
    });

    it("records no rage click when 4 clicks take longer than 1 s", () => {
        open();
        click("plain", 1);
        cy.wait(400);
        click("plain", 1);
        cy.wait(400);
        click("plain", 1);
        cy.wait(400);
        click("plain", 1);
        click("third", 4);
        waitForBrief(["rage_click div#third.area"]);
    });

    it("records a dead click for a control that changes nothing in 2 s, and none for one that changes the address", () => {
        open();
        click("moves", 1);
        click("pay", 1);
        waitForBrief(["dead_click button#pay"]);
        cy.window().then((win) => {
            var event = signals()[0];
            expect(event.segmentation.tag).to.equal("button");
            expect(event.segmentation.view).to.equal(VIEW);
            expect(win.location.search).to.equal("?moved=1");
        });
    });

    it("records no dead click for a control that changes the DOM or scrolls the page", () => {
        open();
        click("works", 1);
        click("scrolls", 1);
        cy.window().should((win) => {
            expect(win.scrolledAt, "the page scrolled").to.be.a("number");
        });
        click("pay", 1);
        waitForBrief(["dead_click button#pay"]);
    });

    it("checks no click with a modifier key, and no link that opens a new tab or downloads", () => {
        open();
        click("pay", 1, { ctrlKey: true });
        click("pay", 1, { metaKey: true });
        click("newtab", 1);
        click("download", 1);
        click("pay", 1);
        waitForBrief(["dead_click button#pay"]);
    });

    it("records an error click with the error name for the first uncaught error within 2 s after a click", () => {
        open();
        click("breaks", 1);
        waitForBrief(["error_click button#breaks"]);
        cy.window().then(() => {
            expect(signals()[0].segmentation.error).to.equal("TypeError");
        });
        click("rejects", 1);
        waitForBrief(["error_click button#breaks", "error_click button#rejects"]);
        cy.window().then(() => {
            expect(signals()[1].segmentation.error).to.equal("unhandledrejection");
        });
        click("twice", 1);
        waitForBrief(["error_click button#breaks", "error_click button#rejects", "error_click button#twice"]);
        cy.window().then(() => {
            expect(signals()[2].segmentation.error).to.equal("Error");
        });
    });

    it("records only an error click, no dead click, for a control that throws and changes nothing", () => {
        open();
        click("throws", 1);
        click("pay", 1);
        waitForBrief(["error_click button#throws", "dead_click button#pay"]);
    });

    it("records no error click for an error that comes more than 2 s after the click", () => {
        open();
        click("late", 1);
        cy.window({ timeout: hp.lWait }).should((win) => {
            expect(win.lateThrown, "the late error was thrown").to.equal(true);
        });
        click("breaks", 1);
        waitForBrief(["error_click button#breaks"]);
    });

    it("adds a breadcrumb to the crash report of an error that follows a click, and none to one without a click", () => {
        open("?errors=1");
        cy.window().then((win) => {
            win.eval("setTimeout(function () { throw new Error('no click'); }, 0);");
        });
        cy.window({ timeout: hp.lWait }).should(() => {
            expect(crashes()).to.have.length(1);
        });
        click("breaks", 1);
        cy.window({ timeout: hp.lWait }).should(() => {
            expect(crashes()).to.have.length(2);
        });
        cy.window().then(() => {
            expect(crashes()[0]._logs || "").to.not.contain("error click");
            expect(crashes()[1]._logs).to.equal("error click: button#breaks on " + VIEW);
        });
        waitForBrief(["error_click button#breaks"]);
    });

    it("records nothing inside an element with the cly_friction_ignore class", () => {
        open();
        click("stepper", 6);
        click("pay", 1);
        click("third", 4);
        waitForBrief(["rage_click div#third.area", "dead_click button#pay"]);
    });

    it("adds the first 32 characters of visible text only with element_text, and never an input value or email-like text", () => {
        open("?friction=" + encodeURIComponent(JSON.stringify({ element_text: true })));
        click("long", 4);
        click("email", 4);
        click("field", 4);
        cy.window({ timeout: hp.lWait }).should(() => {
            var rage = signals().filter((event) => event.segmentation.type === "rage_click");
            expect(rage.map((event) => event.segmentation.el)).to.deep.equal(["button#long.cta.big", "button#email", "input#field"]);
            expect(rage[0].segmentation.text).to.equal("Complete your order and pay secu");
            expect(rage[1].segmentation).to.not.have.property("text");
            expect(rage[2].segmentation).to.not.have.property("text");
            expect(rage[2].segmentation.tag).to.equal("input");
        });
    });

    it("keeps at most max_per_view events of each signal for one page path", () => {
        open("?friction=" + encodeURIComponent(JSON.stringify({ max_per_view: 2 })));
        click("plain", 4);
        click("other", 4);
        click("third", 4);
        click("pay", 1);
        waitForBrief(["rage_click div#plain.area", "rage_click div#other.area", "dead_click button#pay"]);
    });

    it("keeps the default of each invalid friction option", () => {
        open("?friction=" + encodeURIComponent(JSON.stringify({ rage_clicks: 2, rage_ms: -5, rage_px: "wide", dead_ms: "soon", max_per_view: 0, element_text: "yes" })));
        click("plain", 3);
        click("pay", 1);
        click("third", 4);
        waitForBrief(["rage_click div#third.area", "dead_click button#pay"]);
        cy.window().then(() => {
            expect(signals()[0].segmentation).to.not.have.property("text");
        });
    });

    it("records nothing without the clicks consent, and records once it is given", () => {
        open("?consent=1");
        click("plain", 4);
        click("other", 1);
        cy.window().then((win) => {
            win.Countly.add_consent("clicks");
        });
        click("third", 4);
        waitForBrief(["rage_click div#third.area"]);
    });

    it("records nothing while the behavior settings turn fst off, and records while they turn it on", () => {
        open("?fst=false");
        click("plain", 4);
        click("pay", 1);
        // nothing can be waited for here: the 2 s dead click window must pass before the absence means anything
        cy.wait(2500);
        cy.window().then(() => {
            expect(brief()).to.deep.equal([]);
        });
        open("?fst=true");
        click("plain", 4);
        waitForBrief(["rage_click div#plain.area"]);
    });
});
