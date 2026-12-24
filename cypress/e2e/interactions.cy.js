/* eslint-disable require-jsdoc */
var hp = require("../support/helper.js");

// [CLY]_action interactions (fixtures/interactions.html): frustration signals from track_clicks
// (rage, dead and error clicks), track_inputs (fields changed and forms sent, without their
// values) and track_scrolls' scroll stops. They feed Session Replay's timelines and studies, and
// heatmaps; test_mode keeps them in the SDK's queues, where the tests read them.

function openPage() {
    hp.haltAndClearStorage(() => {
        cy.visit("./cypress/fixtures/interactions.html");
    });
    cy.window().its("Countly.app_key").should("equal", hp.appKey);
}

/**
 * The [CLY]_action segments the SDK queued, from its event queue and the requests it built from it
 * @returns {Cypress.Chainable<Array>} segmentations, in the order recorded
 */
function actions() {
    return cy.fetch_local_request_queue().then((rq) => {
        var out = [];
        rq.filter((r) => r.events).forEach((r) => {
            JSON.parse(r.events).forEach((e) => {
                if (e.key === "[CLY]_action") {
                    out.push(e.segmentation);
                }
            });
        });
        return cy.fetch_local_event_queue().then((eq) => out.concat(eq.filter((e) => e.key === "[CLY]_action").map((e) => e.segmentation)));
    });
}

const ofType = (list, type) => list.filter((a) => a.type === type);

describe("Interactions: frustration signals, inputs and scroll stops", () => {
    beforeEach(() => {
        // the failing button's error is for the SDK to notice, not a failure of the test
        cy.on("uncaught:exception", () => false);
    });

    it("three quick clicks on one spot are one rage click, besides the click itself", () => {
        openPage();
        cy.get("#works").click().click().click().click();
        cy.wait(1500);
        actions().then((list) => {
            var rage = ofType(list, "rage_click");
            expect(rage).to.have.length(1);
            expect(rage[0]).to.include({ sel: "button#works", tag: "button", txt: "Save" });
            expect(rage[0].x).to.be.a("number");
            expect(rage[0].y).to.be.a("number");
            // a click a second, and the button changed the page, so it was not dead
            expect(ofType(list, "click")).to.have.length(1);
            expect(ofType(list, "dead_click")).to.have.length(0);
        });
    });

    ["cly-mask", "cly-block"].forEach((hidden) => {
        it("a click inside " + hidden + " is not recorded, whatever it does, and the next one outside of it is", () => {
            openPage();
            cy.window().then((win) => {
                var pad = win.document.createElement("div");
                pad.className = hidden;
                pad.innerHTML = "<button id='key5' type='button'><span id='five'>5</span></button>";
                win.document.body.insertBefore(pad, win.document.body.firstChild);
            });
            cy.get("#five").click().click().click().click();
            cy.wait(1200);
            cy.get("#works").click();
            cy.wait(1200);
            actions().then((list) => {
                expect(list.map((a) => a.sel).filter((sel) => sel !== "button#works").join(", "), "the hidden button").to.equal("");
                expect(ofType(list, "click"), "the button outside of it").to.have.length(1);
            });
        });
    });

    it("a click on a button that changes nothing is a dead click, and one that changes the page is not", () => {
        openPage();
        cy.get("#dead").click();
        cy.wait(1100);
        cy.get("#works").click();
        cy.wait(1500);
        actions().then((list) => {
            var dead = ofType(list, "dead_click");
            expect(dead).to.have.length(1);
            expect(dead[0]).to.include({ sel: "button#dead", tag: "button", txt: "Does nothing" });
            expect(ofType(list, "click").map((a) => a.sel)).to.deep.equal(["button#dead", "button#works"]);
        });
    });

    it("a click into a field, on a box, a list or a field's label is never a dead click: focus and values change no part of the page", () => {
        openPage();
        ["#name", "#search", "#note", "#terms"].forEach((field) => {
            cy.get(field).click();
            cy.wait(1100);
        });
        // Cypress does not click a list, which opens the browser's own menu: the click event alone
        cy.get("#plan").trigger("click");
        cy.wait(1100);
        cy.contains("label", "Agree").click();
        cy.wait(1500);
        actions().then((list) => {
            expect(ofType(list, "dead_click"), "dead clicks").to.have.length(0);
            expect(ofType(list, "click").length, "the clicks themselves").to.be.at.least(5);
        });
    });

    it("a click followed by a JavaScript error is an error click, not a dead one", () => {
        openPage();
        cy.get("#throws").click();
        cy.wait(1500);
        actions().then((list) => {
            var error = ofType(list, "error_click");
            expect(error).to.have.length(1);
            expect(error[0]).to.include({ sel: "button#throws", txt: "Breaks" });
            expect(ofType(list, "dead_click")).to.have.length(0);
        });
    });

    it("a changed field and a sent form are recorded without what was typed", () => {
        openPage();
        cy.get("#name").type("Ada Lovelace").blur();
        cy.get("#secret").type("hunter2").blur();
        cy.get("#send").click();
        cy.wait(800);
        actions().then((list) => {
            var inputs = ofType(list, "input");
            expect(inputs.map((a) => [a.sel, a.form, a.itype])).to.deep.equal([
                ["input#name", "form#signup", "text"],
                ["input#secret", "form#signup", "password"],
            ]);
            inputs.forEach((a) => {
                expect(a.tag).to.equal("input");
            });
            // the form's selector, though a field named "id" shadows the form's id property
            var submit = ofType(list, "submit");
            expect(submit).to.have.length(1);
            expect(submit[0]).to.include({ sel: "form#signup", tag: "form", form: "form#signup" });
            expect(submit[0]).not.to.have.property("itype");
            // nothing typed leaves the page
            expect(JSON.stringify(list)).not.to.contain("Ada Lovelace");
            expect(JSON.stringify(list)).not.to.contain("hunter2");
        });
    });

    it("what is around an editable element is recorded without what was typed in it", () => {
        openPage();
        cy.window().then((win) => {
            // a component that listens on itself and has the editable element inside it
            win.document.getElementById("notes").innerHTML = "<x-editor id='editor'><div id='typed' contenteditable='true'>Ada Lovelace</div></x-editor><div id='card' role='button' aria-label='Reply'><div contenteditable='true'>hunter2</div></div>";
            win.document.getElementById("editor").dispatchEvent(new win.Event("change", { bubbles: true }));
        });
        cy.get("#editor").then((el) => el[0].click());
        cy.get("#card").then((el) => el[0].click());
        cy.wait(1500);
        actions().then((list) => {
            expect(list.length, "events").to.be.at.least(2);
            expect(JSON.stringify(list)).not.to.contain("Ada");
            expect(JSON.stringify(list)).not.to.contain("hunter2");
            expect(list.some((a) => a.txt === "Reply"), "the name the page gives it").to.equal(true);
        });
    });

    it("a click on a suggestion is recorded without its label, and one on another button with it", () => {
        openPage();
        cy.window().then((win) => {
            var box = win.document.createElement("div");
            box.innerHTML = "<input id='mail'><p id='plain'>janedoe@gmail.com</p><ul role='listbox'><li id='marked' role='option'>janedoe@example.com</li></ul><button id='other' type='button'>Continue</button>";
            win.document.body.prepend(box);
            // the page keeps the focus in the field, as a list of suggestions does
            win.document.getElementById("plain").addEventListener("mousedown", (e) => e.preventDefault());
        });
        cy.get("#mail").type("janedoe");
        cy.wait(1500);
        cy.get("#plain").click();
        cy.wait(1500);
        cy.get("#other").click();
        cy.wait(1500);
        cy.get("#marked").click();
        cy.wait(1500);
        actions().then((list) => {
            ["p#plain", "li#marked"].forEach((sel) => {
                var clicks = list.filter((a) => a.sel === sel);
                expect(clicks.length, "clicks on " + sel).to.be.at.least(1);
                clicks.forEach((a) => expect(a).not.to.have.property("txt"));
            });
            expect(list.find((a) => a.sel === "button#other").txt).to.equal("Continue");
            expect(JSON.stringify(list)).not.to.contain("janedoe");
        });
    });

    it("a field names its form and its type, also from outside the form, and a field in no form names none", () => {
        openPage();
        cy.get("#nickname").type("Ada").blur();
        cy.get("#email").type("ada@example.com").blur();
        cy.get("#plan").select("pro");
        cy.get("#terms").check();
        cy.get("#note").type("Hello").blur();
        cy.get("#search").type("pricing").blur();
        cy.get("form.newsletter").submit();
        cy.wait(800);
        actions().then((list) => {
            var inputs = ofType(list, "input");
            expect(inputs.map((a) => [a.sel, a.form, a.itype])).to.deep.equal([
                ["input#nickname", "form#signup", "text"],
                ["input#email", "body > form.newsletter", "email"],
                ["select#plan", "body > form.newsletter", "select-one"],
                ["input#terms", "body > form.newsletter", "checkbox"],
                ["textarea#note", "body > form.newsletter", "textarea"],
                ["input#search", undefined, "search"],
            ]);
            expect(inputs[5]).not.to.have.property("form");
            // a form without an id is named the way any element is (up to three levels)
            var submit = ofType(list, "submit");
            expect(submit).to.have.length(1);
            expect(submit[0]).to.include({ sel: "body > form.newsletter", form: "body > form.newsletter" });
            expect(JSON.stringify(list)).not.to.contain("ada@example.com");
            expect(JSON.stringify(list)).not.to.contain("pricing");
        });
    });

    it("scrolling a quarter of the screen or more is one scroll stop where it settles, and a nudge is none", () => {
        openPage();
        cy.window().then((win) => {
            win.scrollTo(0, 20);
        });
        cy.wait(800);
        cy.window().then((win) => {
            win.scrollTo(0, 1500);
        });
        cy.wait(800);
        cy.window().then((win) => {
            actions().then((list) => {
                var stops = ofType(list, "scroll_stop");
                expect(stops).to.have.length(1);
                expect(stops[0].sy).to.equal(1500);
                // the bottom of what was on screen
                expect(stops[0].y).to.equal(1500 + win.innerHeight);
                expect(stops[0].height).to.be.above(4000);
            });
        });
    });
});
