/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

const widget = { _id: "widget_id", type: "nps", name: "NPS widget" };

function initMain(extra) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true,
        debug: true
    }, extra));
}

/**
 * Asks for the widget list and for the data of a widget, and keeps what each callback gets
 * @returns {Array<Object>} one entry per callback call: which callback, the list or the data, and the error
 */
function askForWidgets() {
    var calls = [];
    Countly.get_available_feedback_widgets((widgets, error) => calls.push({ name: "list", value: widgets, error: error }));
    Countly.getFeedbackWidgetData(widget, (data, error) => calls.push({ name: "data", value: data, error: error }));
    return calls;
}

/**
 * Checks that both callbacks ran once, each with null and an Error
 * @param {Array<Object>} calls - what askForWidgets kept
 */
function expectErrors(calls) {
    expect(calls.map((call) => call.name), "the callbacks that ran").to.deep.equal(["list", "data"]);
    calls.forEach((call) => {
        expect(call.value, "what the " + call.name + " callback got").to.equal(null);
        expect(call.error, "the error the " + call.name + " callback got").to.be.an.instanceOf(Error);
    });
}

describe("Feedback widget callbacks", () => {
    it("get null and an Error when the server answers with an error", () => {
        hp.haltAndClearStorage(() => {
            initMain({ fake_request_handler: () => ({ status: 500, responseText: "Internal Server Error" }) });
            var calls = askForWidgets();
            cy.wrap(calls).should("have.length", 2).then(() => {
                calls.sort((a, b) => (a.name === "list" ? -1 : 1));
                expectErrors(calls);
            });
        });
    });
    it("get null and an Error in offline mode", () => {
        hp.haltAndClearStorage(() => {
            initMain({ offline_mode: true });
            expectErrors(askForWidgets());
        });
    });
    it("get null and an Error while the SDK behavior settings turn networking off", () => {
        hp.haltAndClearStorage(() => {
            initMain({ behavior_settings: { c: { networking: false } }, disable_sdk_behavior_settings_updates: true });
            expectErrors(askForWidgets());
        });
    });
    it("get null and an Error for a widget without a type", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            var calls = [];
            Countly.getFeedbackWidgetData({ _id: "widget_id" }, (data, error) => calls.push({ value: data, error: error }));
            expect(calls.length, "the callback calls").to.equal(1);
            expect(calls[0].value, "the data").to.equal(null);
            expect(calls[0].error, "the error").to.be.an.instanceOf(Error);
        });
    });
    it("get the list and no error when the server answers", () => {
        hp.haltAndClearStorage(() => {
            initMain({ fake_request_handler: () => ({ status: 200, responseText: JSON.stringify({ result: [widget] }) }) });
            var calls = [];
            Countly.get_available_feedback_widgets((widgets, error) => calls.push({ value: widgets, error: error }));
            cy.wrap(calls).should("have.length", 1).then(() => {
                expect(calls[0].value, "the list").to.deep.equal([widget]);
                expect(calls[0].error, "the error").to.equal(null);
            });
        });
    });
});
