/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

// inits the SDK with a server that gives the widget list, after removing the widgets earlier tests left on the page
function initWithList(list) {
    document.querySelectorAll("[id^='countly-surveys-wrapper'], [id^='countly-ratings-wrapper']").forEach((element) => element.remove());
    Countly.init({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true,
        debug: true,
        fake_request_handler: () => ({ status: 200, responseText: JSON.stringify({ result: list }) })
    });
}

// the ID of the NPS or survey widget shown on the page, or null when none is shown
function shownWidgetId() {
    var iframe = document.getElementById("countly-surveys-iframe");
    return iframe ? new URL(iframe.getAttribute("src")).searchParams.get("widget_id") : null;
}

describe("Choosing the widget that showNPS, showSurvey and showRating show", () => {
    it("shows the widget whose ID matches, before a widget that has the same text as its name", () => {
        hp.haltAndClearStorage(() => {
            initWithList([
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa2", type: "nps", name: "aaaaaaaaaaaaaaaaaaaaaaa1" },
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "nps", name: "Checkout NPS" }
            ]);
            Countly.feedback.showNPS("aaaaaaaaaaaaaaaaaaaaaaa1");
            cy.wait(hp.sWait2).then(() => {
                expect(shownWidgetId()).to.equal("aaaaaaaaaaaaaaaaaaaaaaa1");
            });
        });
    });
    it("shows the widget whose name matches, before a widget that has the same text as a tag", () => {
        hp.haltAndClearStorage(() => {
            initWithList([
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "nps", name: "Home NPS", tg: ["Checkout NPS"] },
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa2", type: "nps", name: "Checkout NPS" }
            ]);
            Countly.feedback.showNPS("Checkout NPS");
            cy.wait(hp.sWait2).then(() => {
                expect(shownWidgetId()).to.equal("aaaaaaaaaaaaaaaaaaaaaaa2");
            });
        });
    });
    it("shows no widget when no widget matches, instead of another widget of the type", () => {
        hp.haltAndClearStorage(() => {
            initWithList([
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "nps", name: "Home NPS", tg: ["home"] }
            ]);
            Countly.feedback.showNPS("Checkout NPS");
            cy.wait(hp.sWait2).then(() => {
                expect(shownWidgetId()).to.equal(null);
            });
        });
    });
    it("finds a widget by its tag when another widget of the type has no tags", () => {
        hp.haltAndClearStorage(() => {
            initWithList([
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "nps", name: "Home NPS" },
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa2", type: "nps", name: "Checkout NPS", tg: ["checkout"] }
            ]);
            Countly.feedback.showNPS("checkout");
            cy.wait(hp.sWait2).then(() => {
                expect(shownWidgetId()).to.equal("aaaaaaaaaaaaaaaaaaaaaaa2");
            });
        });
    });
    it("shows the first widget of the type when no name, ID or tag is given", () => {
        hp.haltAndClearStorage(() => {
            initWithList([
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa1", type: "survey", name: "A survey" },
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa2", type: "nps", name: "Home NPS" },
                { _id: "aaaaaaaaaaaaaaaaaaaaaaa3", type: "nps", name: "Checkout NPS" }
            ]);
            Countly.feedback.showNPS();
            cy.wait(hp.sWait2).then(() => {
                expect(shownWidgetId()).to.equal("aaaaaaaaaaaaaaaaaaaaaaa2");
            });
        });
    });
});
