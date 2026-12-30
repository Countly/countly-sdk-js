var hp = require("../support/helper");

const PAGE = "./cypress/fixtures/frustration_clicks.html";
const VIEW = "/cypress/fixtures/frustration_clicks.html";
const TYPES = ["rage_click", "dead_click", "error_click"];
const ALL = { rage: true, dead: true, error: true };
const START = Date.UTC(2026, 11, 1, 12);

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
 * The "[CLY]_action" events recorded so far, from the stored requests and the event queue, oldest first
 * @returns {Array} events
 */
function actions() {
    var events = [];
    stored(hp.appKey + "/cly_queue").forEach((request) => {
        if (request.events) {
            events = events.concat(JSON.parse(request.events));
        }
    });
    return events.concat(stored(hp.appKey + "/cly_event")).filter((event) => event.key === "[CLY]_action");
}

/**
 * The recorded frustration clicks, oldest first
 * @returns {Array} events
 */
function frustrationClicks() {
    return actions().filter((event) => TYPES.indexOf(event.segmentation.type) !== -1);
}

/**
 * Checks that the recorded frustration clicks are exactly the expected ones
 * @param {Array} expected - strings such as "rage_click div#plain", in the order they were recorded
 */
function check(expected) {
    cy.window().should(() => {
        expect(frustrationClicks().map((event) => event.segmentation.type + " " + event.segmentation.sel)).to.deep.equal(expected);
    });
}

/**
 * Opens the test page after the SDK of the previous test was halted and the storage cleared
 * @param {Array=} calls - arguments of each track_clicks call, one call with every option on when absent
 * @param {String=} query - more of the query string, such as "&consent=1"
 * @param {Function=} prepare - gets the window of the page before its scripts run
 * @param {Boolean=} hasRealClock - true for a page with the real clock instead of one that only cy.tick moves
 */
function open(calls, query, prepare, hasRealClock) {
    hp.haltAndClearStorage(() => {
        if (!hasRealClock) {
            cy.clock(START);
        }
        cy.visit(PAGE + "?calls=" + encodeURIComponent(JSON.stringify(calls || [[null, ALL]])) + (query || ""), prepare ? { onBeforeLoad: prepare } : {});
    });
    cy.window().should((win) => {
        expect(win.Countly && win.Countly.i, "the SDK is initialized").to.be.ok;
    });
}

/**
 * Finds an element of the page
 * @param {Window} win - the window of the page
 * @param {String} selector - CSS selector of the element, or of a component and of the element in it with ">>>" between them
 * @returns {Element} the element
 */
function find(win, selector) {
    return selector.split(" >>> ").reduce((root, part) => (root.shadowRoot || root).querySelector(part), win.document);
}

/**
 * Dispatches a click that was made at a time of the page's clock, which the browser does not know
 * @param {Element} element - the clicked element
 * @param {MouseEvent} event - the click
 * @param {Number} time - when it was made
 */
function dispatchClick(element, event, time) {
    Object.defineProperty(event, "timeStamp", { value: time });
    element.dispatchEvent(event);
}

/**
 * Clicks an element of the page with a dispatched click event
 * @param {String} selector - selector of the element, see find
 * @param {Object=} options - more MouseEvent options; "right" moves the click that many pixels to the right, "times" repeats it at the same moment, and "time" is the event's own time when the page gets it later
 */
function click(selector, options) {
    var given = Object.assign({ right: 0, times: 1 }, options);
    cy.window().then((win) => {
        var element = find(win, selector);
        for (var i = 0; i < given.times; i++) {
            var box = element.getBoundingClientRect();
            var event = new win.MouseEvent("click", Object.assign({ bubbles: true, composed: true, cancelable: true, view: win, button: 0, detail: i + 1, clientX: box.left + 5 + given.right, clientY: box.top + 5 }, given));
            dispatchClick(element, event, given.time || win.Date.now());
        }
    });
}

/**
 * Presses and clicks an element, with the events a browser sends for it
 * @param {String} selector - selector of the element, see find
 */
function press(selector) {
    cy.window().then((win) => {
        var element = find(win, selector);
        element.dispatchEvent(new win.PointerEvent("pointerdown", { bubbles: true, composed: true, pointerType: "mouse" }));
        element.dispatchEvent(new win.MouseEvent("mousedown", { bubbles: true, composed: true }));
        element.dispatchEvent(new win.FocusEvent("focusin", { bubbles: true, composed: true }));
    });
    cy.wait(60);
    cy.window().then((win) => {
        var element = find(win, selector);
        element.dispatchEvent(new win.MouseEvent("mouseup", { bubbles: true, composed: true }));
        dispatchClick(element, new win.MouseEvent("click", { bubbles: true, composed: true, cancelable: true, view: win, button: 0, detail: 1 }), win.Date.now());
    });
}

/**
 * Makes the page report an uncaught error, as the browser does when a script throws
 */
function fail() {
    cy.window().then((win) => {
        win.dispatchEvent(new win.ErrorEvent("error", { message: "Uncaught Error: failed", error: new win.Error("failed") }));
    });
}

/**
 * Lets the page answer the last click with what the browser delivers a moment later, then moves its clock
 * @param {Number} ms - how far the clock moves
 */
function pass(ms) {
    cy.wait(60);
    cy.tick(ms);
}

describe("Frustration clicks", () => {
    beforeEach(() => {
        // the page's own errors are what error clicks are about
        cy.on("uncaught:exception", () => false);
    });

    it("records none of them unless track_clicks is asked to", () => {
        open([[null]]);
        click("#pay", { times: 5 });
        click("#breaks");
        pass(2000);
        cy.window().then(() => {
            expect(actions().map((event) => event.segmentation.type)).to.deep.equal(["click"]);
        });
    });

    it("records one rage click for 4 clicks in a row within 1 s, at the place and time of the first, however many follow", () => {
        open();
        cy.window().then((win) => {
            win.scrollTo(0, 15);
        });
        [333, 333, 334, 1000].forEach((pause) => {
            click("#plain");
            cy.tick(pause);
        });
        click("#plain", { times: 4 });
        cy.window().then((win) => {
            var box = win.document.getElementById("plain").getBoundingClientRect();
            expect(frustrationClicks()).to.have.length(1);
            var event = frustrationClicks()[0];
            expect(event.count).to.equal(1);
            expect(event.timestamp).to.equal(START);
            expect(event.segmentation).to.deep.equal({
                type: "rage_click",
                x: Math.round(box.left + win.scrollX + 5),
                y: Math.round(box.top + win.scrollY + 5),
                width: win.document.documentElement.scrollWidth,
                height: win.document.documentElement.scrollHeight,
                view: VIEW,
                sel: "div#plain",
                domain: win.location.hostname
            });
        });
        // a pause ends the row, so 4 more clicks are another rage click
        cy.tick(1001);
        click("#plain", { times: 4 });
        check(["rage_click div#plain", "rage_click div#plain"]);
    });

    it("records no rage click for 3 clicks, for 4 that take longer than 1 s, or for clicks more than 30 px apart", () => {
        open();
        click("#plain", { times: 3 });
        cy.tick(1001);
        [333, 334, 334, 1001].forEach((pause) => {
            click("#plain");
            cy.tick(pause);
        });
        click("#other", { times: 3 });
        click("#other", { right: 31 });
        check([]);
        cy.tick(1001);
        click("#stops", { times: 3 });
        click("#stops", { right: 30 });
        check(["rage_click div#stops"]);
    });

    it("counts with the time of the clicks themselves, as a page that hangs gets them late and all at once", () => {
        open([[null, { rage: true }]]);
        [0, 700, 1400, 2100].forEach((ms) => click("#plain", { time: START + ms }));
        check([]);
        [0, 300, 600, 900].forEach((ms) => click("#other", { time: START + 5000 + ms }));
        check(["rage_click div#other"]);
    });

    it("records the size the page had at the click, which its position belongs to", () => {
        var height;
        open([[null, { rage: true }]]);
        cy.window().then((win) => {
            height = win.document.documentElement.scrollHeight;
        });
        for (var i = 0; i < 4; i++) {
            click("#grows");
        }
        check(["rage_click button#grows"]);
        cy.window().then((win) => {
            click("#grows");
            cy.window().then(() => {
                expect(win.document.documentElement.scrollHeight, "the page is longer now").to.be.above(height + 3000);
                expect(frustrationClicks()[0].segmentation.height).to.equal(height);
            });
        });
    });

    it("sees a click that the page stops at the window", () => {
        open([[null, { rage: true }]], "&stopped=1");
        click("#plain", { times: 4 });
        check(["rage_click div#plain"]);
    });

    it("records a click on a link or a button that changes nothing for 2 s as a dead click, with the time of the click", () => {
        open();
        click("#pay");
        cy.tick(100);
        click("#pay");
        pass(1899);
        check([]);
        cy.tick(1);
        check(["dead_click button#pay"]);
        cy.window().then(() => {
            expect(frustrationClicks()[0].timestamp).to.equal(START);
            expect(frustrationClicks()[0].segmentation.view).to.equal(VIEW);
        });
        var found = ["dead_click button#pay"];
        ["a#placeholder", "a#noaddress", "a#script", "a#data", "a#routed", "button#keeps"].forEach((link) => {
            found = found.concat("dead_click " + link);
            click(link);
            pass(2000);
            check(found);
        });
        click("#plain");
        pass(2000);
        check(found);
        // the second press comes while the first click waits, and the pointer then moves over an element that fades
        press("#pay");
        cy.tick(100);
        press("#pay");
        cy.window().then((win) => {
            win.document.getElementById("out").dispatchEvent(new win.TransitionEvent("transitionrun", { bubbles: true }));
        });
        pass(1900);
        check(found.concat("dead_click button#pay"));
        cy.tick(2000);
        check(found.concat("dead_click button#pay"));
    });

    it("records no dead click when the page responds: a DOM change, another address, a scroll, a focus move, a popover or the browser's own message about a missing field", () => {
        open();
        cy.window().then((win) => {
            // the browser then has no focus to move when it shows its message
            win.document.getElementById("needed").focus();
        });
        cy.wait(60);
        ["#sends", "#works", "#moves", "#scrolls", "#focuses", "#opens"].forEach((control) => {
            cy.window().then((win) => {
                win.scrolledAt = 0;
            });
            click(control);
            if (control === "#scrolls") {
                // the browser reports a scroll with its next frame
                cy.window().its("scrolledAt").should("be.above", 0);
            }
            pass(2000);
            check([]);
        });
        click("#pay");
        pass(2000);
        check(["dead_click button#pay"]);
    });

    it("records no dead click when the response is no DOM change: a form field, media, full screen or the print dialog", () => {
        open();
        cy.window().then((win) => {
            Object.defineProperty(win.document.getElementById("secret"), "value", {
                get: () => {
                    win.readPassword = true;
                    return "";
                }
            });
        });
        ["#adds", "#checks", "#selectsall", "#plays", "#pauses", "#mutes", "#enlarges", "#prints", "#leaves", "#opensfile"].forEach((control) => {
            click(control);
            pass(2000);
            check([]);
        });
        click("#pay");
        pass(2000);
        check(["dead_click button#pay"]);
        cy.window().then((win) => {
            expect(win.readPassword, "a password field was read").to.equal(undefined);
        });
    });

    it("records no dead click when the page responds to the press before the click, unless only the button itself looks pressed", () => {
        open();
        ["#addsearly", "#unfolds", "#likes", "#fades", "#spins"].forEach((control) => {
            press(control);
            pass(2000);
            check([]);
        });
        press("#presses");
        pass(2000);
        check(["dead_click button#presses"]);
    });

    it("sees a response in a component, and finds a dead click there whether the page or the component is watched", () => {
        open([[null, { dead: true }]]);
        press("#counts");
        pass(2000);
        check([]);
        // these leave no change of the DOM, and nothing of them leaves the component
        ["#adds", "#slides", "#opens", "#plays"].forEach((control) => {
            press("#counter >>> " + control);
            if (control === "#slides") {
                // the browser reports a scroll with its next frame
                cy.window().should((win) => {
                    expect(win.document.getElementById("counter").shadowRoot.getElementById("row").scrollLeft).to.equal(50);
                });
                cy.wait(200);
            }
            pass(2000);
            check([]);
        });
        press("#counter >>> #idle");
        pass(2000);
        check(["dead_click button#idle"]);
        cy.window().then((win) => {
            win.Countly.track_clicks(win.document.getElementById("counter").shadowRoot, { dead: true });
        });
        press("#counter >>> #idle");
        pass(2000);
        check(["dead_click button#idle", "dead_click button#idle"]);
    });

    it("sees a response in a frame whose document is watched", () => {
        open([[null]]);
        cy.window().then((win) => {
            var frame = win.document.body.appendChild(win.document.createElement("iframe"));
            frame.contentDocument.body.innerHTML = "<button id='inframe' onclick='this.nextSibling.textContent = 1'>Works</button><b>0</b><button id='addsinframe' onclick='this.nextSibling.value++'>+</button><input value='1'><button id='deadinframe'>Does nothing</button>";
            win.Countly.track_clicks(frame.contentDocument, { dead: true });
            frame.contentDocument.getElementById("inframe").dispatchEvent(new win.MouseEvent("click", { bubbles: true, detail: 1 }));
        });
        pass(2000);
        check([]);
        cy.window().then((win) => {
            win.document.querySelector("iframe").contentDocument.getElementById("addsinframe").dispatchEvent(new win.MouseEvent("click", { bubbles: true, detail: 1 }));
        });
        pass(2000);
        check([]);
        cy.window().then((win) => {
            win.document.querySelector("iframe").contentDocument.getElementById("deadinframe").dispatchEvent(new win.MouseEvent("click", { bubbles: true, detail: 1 }));
        });
        pass(2000);
        check(["dead_click button#deadinframe"]);
    });

    it("checks nothing for a response while a canvas is in view, as the SDK can not see what is drawn on it", () => {
        open([[null, { dead: true }]]);
        [(win) => win.document.body, (win) => win.document.getElementById("counter").shadowRoot].forEach((place) => {
            cy.window().then((win) => {
                win.drawing = place(win).appendChild(win.document.createElement("canvas"));
                win.drawing.style = "position: fixed; top: 0; left: 0";
            });
            press("#pay");
            pass(2000);
            check([]);
            cy.window().then((win) => {
                win.drawing.remove();
            });
        });
        // one that the visitor has to scroll to
        cy.window().then((win) => {
            win.document.body.appendChild(win.drawing).style = "position: absolute; top: 2500px; left: 0";
        });
        press("#pay");
        pass(2000);
        check(["dead_click button#pay"]);
    });

    it("checks no control that has nothing to change: one that is disabled, a menu that is open, and a tab, page or option that is chosen already", () => {
        open([[null, { dead: true }]]);
        ["#tab", "#current", "#option", "#disabled", "#expanded", "#selectedparent", "#activeparent"].forEach((control) => {
            press(control);
            pass(2000);
        });
        check([]);
        ["#closedtab", "#activebutton"].forEach((control) => {
            press(control);
            pass(2000);
        });
        check(["dead_click a#closedtab", "dead_click button#activebutton"]);
    });

    it("takes no change for a response that a visitor can not see: nodes that show nothing, such as a script, and a value written again", () => {
        var changes = [
            (doc) => doc.head.appendChild(doc.createElement("script")),
            (doc) => doc.body.appendChild(doc.createElement("noscript")),
            (doc) => doc.head.appendChild(Object.assign(doc.createElement("link"), { rel: "preload" })).setAttribute("as", "image"),
            (doc) => doc.head.querySelector("link").remove(),
            (doc) => doc.body.appendChild(doc.createComment("a tracker")),
            (doc) => {
                doc.title = "(1) message";
                doc.querySelector("title").firstChild.data = "(2) messages";
            },
            (doc) => doc.getElementById("out").setAttribute("class", "again"),
            (doc) => {
                doc.getElementById("out").firstChild.data = "the same text";
            }
        ];
        open([[null, { dead: true }]]);
        cy.window().then((win) => {
            win.document.getElementById("out").className = "again";
            win.document.getElementById("out").textContent = "the same text";
        });
        changes.forEach((change, index) => {
            click("#pay");
            cy.window().then((win) => change(win.document));
            pass(2000);
            check(Array(index + 1).fill("dead_click button#pay"));
        });
        ["#styles", "#links"].forEach((control) => {
            click(control);
            pass(2000);
            check(Array(changes.length).fill("dead_click button#pay"));
        });
    });

    it("looks for a response on a page whose own script is called navigation, and leaves no listener and no observer behind", () => {
        var listeners = 0;
        var observers = 0;
        open([[null, { dead: true }]], "", (win) => {
            Object.defineProperty(win, "navigation", { value: () => "the page's own function" });
        });
        cy.window().then((win) => {
            ["addEventListener", "removeEventListener"].forEach((name, index) => {
                var native = win.EventTarget.prototype[name];
                win.EventTarget.prototype[name] = function() {
                    listeners += index ? -1 : 1;
                    return native.apply(this, arguments);
                };
            });
            var observer = win.MutationObserver;
            win.MutationObserver = function(callback) {
                var made = new observer(callback);
                var disconnect = made.disconnect;
                observers++;
                made.disconnect = () => {
                    observers--;
                    disconnect.call(made);
                };
                return made;
            };
        });
        press("#pay");
        cy.window().then(() => {
            expect(listeners, "listeners during the wait").to.be.above(10);
            expect(observers, "observers during the wait").to.equal(1);
        });
        pass(2000);
        check(["dead_click button#pay"]);
        press("#works");
        pass(2000);
        cy.window().then(() => {
            expect(listeners, "listeners after it").to.equal(0);
            expect(observers, "observers after it").to.equal(0);
        });
    });

    it("counts a click on a label once, though the browser passes it on to the field, and no event that only has the name of a click", () => {
        open();
        cy.window().then((win) => {
            for (var i = 0; i < 4; i++) {
                win.document.getElementById("plain").dispatchEvent(new win.CustomEvent("click", { bubbles: true, detail: { from: "a component" } }));
            }
        });
        for (var i = 0; i < 3; i++) {
            click("#label", { clientX: 40, clientY: 40 });
            click("#switch", { clientX: 40, clientY: 40 });
        }
        check([]);
        click("#label", { clientX: 40, clientY: 40 });
        check(["rage_click label#label"]);
    });

    it("leaves the page alone when a form field hides a property of its form", () => {
        open();
        cy.window().then((win) => {
            win.pageErrors = [];
            win.addEventListener("error", (event) => win.pageErrors.push(event.message));
        });
        press("#inform");
        pass(2000);
        click("#plain", { times: 4 });
        cy.window().should((win) => {
            expect(frustrationClicks().pop().segmentation.sel).to.equal("div#plain");
            expect(win.pageErrors).to.deep.equal([]);
        });
    });

    it("records no dead click when a message box stopped the page, nor for a link to the address the page has already", () => {
        open();
        click("#pay");
        cy.clock().then((clock) => {
            // the page's time goes on while its timers wait
            clock.setSystemTime(START + 1000);
        });
        pass(2000);
        check([]);
        cy.window().then((win) => {
            win.document.getElementById("slow").href = win.location.href;
            win.document.getElementById("slow").addEventListener("click", (event) => event.preventDefault());
        });
        cy.wait(60);
        click("#slow");
        pass(2000);
        check([]);
    });

    [
        ["the Navigation API", (win) => win.addEventListener("beforeunload", (event) => event.stopImmediatePropagation())],
        ["beforeunload", (win) => Object.defineProperty(win, "navigation", { value: undefined })],
        ["a link that no script cancelled, as older iPhones have no other sign", (win) => {
            win.addEventListener("beforeunload", (event) => event.stopImmediatePropagation());
            Object.defineProperty(win, "navigation", { value: undefined });
        }],
        ["a form that no script cancelled", (win) => {
            win.addEventListener("beforeunload", (event) => event.stopImmediatePropagation());
            Object.defineProperty(win, "navigation", { value: undefined });
        }, "#submits"]
    ].forEach((sign) => {
        // in real time, as Cypress runs no command while a page loads
        it("records no dead click for a page that takes longer than 2 s to answer, seen by " + sign[0], () => {
            cy.intercept("/slow-page*", { delay: 2500, headers: { "content-type": "text/html" }, body: "<html><body id='arrived'>Arrived</body></html>" });
            open(undefined, undefined, sign[1], true);
            click(sign[2] || "#slow");
            cy.get("body#arrived", { timeout: hp.lWait });
            check([]);
        });
    });

    it("checks no click with a modifier key or another mouse button, and no link that opens elsewhere, for a response", () => {
        open([[null, { dead: true }]]);
        click("#pay", { ctrlKey: true });
        click("#pay", { metaKey: true });
        click("#pay", { shiftKey: true });
        click("#pay", { altKey: true });
        click("#pay", { button: 1 });
        click("#newtab");
        click("#download");
        click("#mail");
        pass(2000);
        check([]);
    });

    it("records one error click for a click that an uncaught error or an unhandled rejection follows within 2 s, and no dead click for it", () => {
        open();
        click("#breaks");
        check(["error_click button#breaks"]);
        click("#rejects");
        check(["error_click button#breaks", "error_click button#rejects"]);
        // more errors after the same click change nothing
        fail();
        click("#throws");
        fail();
        pass(2000);
        check(["error_click button#breaks", "error_click button#rejects", "error_click button#throws"]);
        click("#works");
        pass(2000);
        fail();
        check(["error_click button#breaks", "error_click button#rejects", "error_click button#throws", "error_click button#works"]);
        // the first of two clicks still waits for a response when the error of both comes
        click("#pay");
        cy.tick(150);
        click("#pay");
        cy.tick(500);
        fail();
        pass(2000);
        check(["error_click button#breaks", "error_click button#rejects", "error_click button#throws", "error_click button#works", "error_click button#pay"]);
    });

    it("records no error click for a late error, an error without its object, a cancelled request or the error of a click that is left out", () => {
        open();
        fail();
        click("#works");
        pass(2001);
        fail();
        click("#opaque");
        cy.wait(60);
        click("#aborts");
        cy.wait(60);
        click("#cancels");
        cy.wait(60);
        click("#duplicates");
        cy.wait(60);
        click("#redirects");
        cy.wait(60);
        click("#works");
        cy.wait(60);
        click("#stepperbreaks");
        cy.wait(60);
        check([]);
        click("#breaks");
        check(["error_click button#breaks"]);
    });

    it("gives an error to the click it follows: not to one before a key was used, but to a label whose field breaks and a button that clicks a field", () => {
        open([[null, { error: true }]]);
        cy.window().then((win) => {
            win.document.getElementById("throws").addEventListener("click", (event) => {
                win.usedKey = event.isTrusted && event.detail === 0;
            });
        });
        click("#works");
        cy.get("#throws").focus();
        cy.press(Cypress.Keyboard.Keys.SPACE);
        cy.window().its("usedKey").should("equal", true);
        check([]);
        cy.get("#labelbreaks").click("left");
        check(["error_click label#labelbreaks"]);
        // the click that the button's own script makes belongs to the click of the visitor
        click("#uploads");
        check(["error_click label#labelbreaks", "error_click button#uploads"]);
    });

    it("leaves out clicks inside an element with the cly_frustration_ignore class, and clicks made with the keyboard or by a script", () => {
        open();
        click("#stepper", { times: 6 });
        click("#oneperline", { times: 6 });
        click("#aftertab", { times: 6 });
        click("#plain", { times: 6, detail: 0 });
        cy.window().then((win) => {
            win.document.getElementById("pay").click();
        });
        pass(2000);
        check([]);
    });

    it("records at most 10 of each type while the page path stays the same, and starts again when the visitor comes back", () => {
        var ten = Array(10).fill("rage_click div#plain");
        open();
        for (var i = 0; i < 12; i++) {
            click("#plain", { times: 4, right: i * 60 });
        }
        check(ten);
        click("#pay");
        pass(2000);
        check(ten.concat("dead_click button#pay"));
        click("#moves");
        click("#plain", { times: 4 });
        check(ten.concat("dead_click button#pay", "rage_click div#plain"));
        cy.window().then(() => {
            expect(frustrationClicks()[11].segmentation.view).to.equal("/cypress/fixtures/moved.html");
        });
        cy.go("back");
        cy.location("pathname").should("equal", VIEW);
        cy.tick(1001);
        click("#plain", { times: 4 });
        check(ten.concat("dead_click button#pay", "rage_click div#plain", "rage_click div#plain"));
        cy.window().then(() => {
            expect(frustrationClicks()[12].segmentation.view).to.equal(VIEW);
        });
    });

    it("looks at no click while the visitor has opted out, nor after the SDK is halted", () => {
        open([[null, { rage: true, error: true }]]);
        cy.window().then((win) => {
            win.Countly.opt_out();
        });
        for (var i = 0; i < 11; i++) {
            click("#plain", { times: 4, right: i * 60 });
        }
        click("#works");
        cy.window().then((win) => {
            win.Countly.opt_in();
        });
        fail();
        check([]);
        click("#plain", { times: 4 });
        check(["rage_click div#plain"]);
        click("#works");
        cy.window().then((win) => {
            win.Countly.halt();
        });
        fail();
        click("#other", { times: 4 });
        check(["rage_click div#plain"]);
        cy.window().then(() => {
            // a halted SDK has no app key to store an event under
            expect(stored("undefined/cly_event").filter((event) => TYPES.indexOf(event.segmentation.type) !== -1)).to.have.length(0);
        });
    });

    it("records nothing without the clicks consent, nor when it is withdrawn before the 2 s are over", () => {
        open(undefined, "&consent=1");
        click("#plain", { times: 4 });
        click("#pay");
        cy.window().then((win) => {
            win.Countly.add_consent("clicks");
        });
        pass(2000);
        click("#pay");
        cy.window().then((win) => {
            win.Countly.remove_consent("clicks");
        });
        pass(2000);
        cy.window().then((win) => {
            win.Countly.add_consent("clicks");
        });
        click("#pay");
        cy.window().then((win) => {
            win.Countly.remove_consent("clicks");
            win.Countly.add_consent("clicks");
        });
        pass(2000);
        check([]);
        click("#other", { times: 4 });
        check(["rage_click div#other"]);
    });

    it("records only the types that are on, and warns about an option that is not true or false or has another name", () => {
        open([[null, { rage: "yes", dead: true, error: false }], [null, "rage"], [null, { rage_click: true }], [null, ["rage"]]]);
        click("#plain", { times: 4 });
        click("#breaks");
        cy.wait(60);
        click("#throws");
        pass(2000);
        check(["dead_click button#throws"]);
        cy.window().then((win) => {
            var warnings = win.logs.filter((line) => line.indexOf("warning [Countly] track_clicks") === 0);
            expect(warnings).to.have.length(4);
            expect(warnings[0]).to.contain("[rage]").and.to.contain("[yes]");
            expect(warnings[1]).to.contain("[rage]");
            expect(warnings[2]).to.contain("[rage_click]");
            expect(warnings[3]).to.contain("[0]");
        });
    });

    it("looks only under the given element, and a second call for it adds its options without recording its clicks twice", () => {
        open([["plain"], ["plain", { rage: true }], ["other", { rage: true }], [null, { dead: true }]]);
        click("#stops", { times: 4 });
        // an element inside another watched one does not make one click count as two
        click("#plain", { times: 3 });
        cy.tick(1001);
        check([]);
        click("#plain", { times: 4 });
        click("#other", { times: 4 });
        click("#pay");
        pass(2000);
        check(["rage_click div#plain", "rage_click div#other", "dead_click button#pay"]);
        cy.window().then((win) => {
            var bottom = win.document.getElementById("plain").getBoundingClientRect().bottom;
            // the first click of each group, once for the element and once for the whole page
            expect(actions().filter((event) => event.segmentation.type === "click" && event.segmentation.y < bottom)).to.have.length(4);
        });
    });

    it("gives those that the site does not look for to the recorder of Session Replay while it wants them, 10 of each type for a page that it takes, and none of them in place of one of the site", () => {
        var given = [];
        var state = { wants: true, takes: false };
        open([["plain", { rage: true }]]);
        cy.window().then((win) => {
            win.Countly._internals.recording.attach({
                onFound: (type, click, record) => {
                    if (record) {
                        return false;
                    }
                    given.push(type + " " + click.segments.sel);
                    return state.takes;
                }
            });
            win.Countly._internals.recording.watchClicks(() => state.wants);
        });
        // it takes none of what a recording hides
        click("#other", { times: 4, right: 800 });
        cy.then(() => {
            state.takes = true;
        });
        for (var i = 0; i < 12; i++) {
            click("#other", { times: 4, right: i * 60 });
        }
        click("#plain", { times: 4 });
        click("#pay");
        pass(2000);
        check(["rage_click div#plain"]);
        cy.then(() => {
            expect(given).to.deep.equal(Array(11).fill("rage_click div#other").concat("dead_click button#pay"));
            state.wants = false;
        });
        click("#breaks");
        cy.tick(1001);
        click("#plain", { times: 4 });
        check(["rage_click div#plain", "rage_click div#plain"]);
        cy.then(() => {
            expect(given).to.have.length(12);
        });
    });

    it("names the element by its tag with its id, or with two classes and two parents, without names that look generated", () => {
        open([[null, { rage: true }]]);
        click("[data-test=icon]", { times: 4 });
        check(["rage_click section > div.card > span.icon.large"]);
        [".one", ".two", ".three"].forEach((button) => {
            cy.tick(1001);
            click(button, { times: 4 });
        });
        check(["rage_click section > div.card > span.icon.large", "rage_click section > div.card > button.one", "rage_click section > div.card > button.two", "rage_click section > div.card > button.three"]);
    });
});
