/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

const APP_KEY = "TEST_APP_KEY";
const URL = "https://your.domain.count.ly";

function initMain() {
    return Countly.init({
        app_key: APP_KEY,
        url: URL,
        app_version: "9.9",
        test_mode: true,
        debug: true
    });
}

// The SDK is `require`d into the SPEC frame (dist/legacy/index.cjs, the legacy UMD
// build), so `presentWidget` injects its modal into THIS document — NOT the
// (empty, about:blank) application-under-test iframe that bare `cy.get(...)`
// queries. Resolve the injected iframe against the spec-frame `document` where
// the SDK actually appended it. `presentWidget` injects synchronously, so the
// element is present immediately after the call. The faithful
// present_feedback_widget port mounts a `countly-{surveys|ratings}-wrapper-{id}`
// div holding the iframe.
function widgetWrapper(widgetId) {
    return document.getElementById("countly-surveys-wrapper-" + widgetId)
        || document.getElementById("countly-ratings-wrapper-" + widgetId);
}
function widgetIframe(widgetId) {
    const wrapper = widgetWrapper(widgetId);
    return wrapper ? wrapper.querySelector("iframe") : null;
}

// Resolve the injected iframe's URL for a given widget id.
function widgetIframeUrl(widgetId) {
    const iframe = widgetIframe(widgetId);
    expect(iframe, "injected iframe for widget " + widgetId).to.not.be.null;
    return new window.URL(iframe.getAttribute("src"));
}

describe("feedback widget presentation iframe URL (legacy UMD parity)", () => {
    // The modal is injected into the persistent spec-frame document; halt()
    // between tests does not tear it down. Drop any leftover widget node so
    // each test (and any sibling spec sharing the frame) starts clean —
    // mirrors the unit suite's afterEach.
    afterEach(() => {
        document.querySelectorAll(".countly-surveys-wrapper, .countly-ratings-wrapper, #csbg, .countly-feedback-sticker").forEach((n) => n.remove());
    });

    it("builds /feedback/nps with the legacy param set", () => {
        hp.haltAndClearStorage(() => {
            const inst = initMain();
            inst.feedback.presentWidget({ _id: "W1", type: "nps" });
            const url = widgetIframeUrl("W1");
            expect(url.pathname).to.equal("/feedback/nps");
            const p = url.searchParams;
            expect(p.get("widget_id")).to.equal("W1");
            expect(p.get("app_key")).to.equal(APP_KEY);
            expect(p.get("device_id")).to.not.be.null;
            expect(p.get("sdk_name")).to.equal("countly-sdk-javascript");
            expect(p.get("sdk_version")).to.not.be.null;
            expect(p.get("platform")).to.equal("web");
            expect(p.get("app_version")).to.equal("9.9");
            expect(p.get("widget_v")).to.equal("web");
            expect(p.has("latest_app_version")).to.equal(false);
            expect(p.has("av")).to.equal(false);
            const custom = JSON.parse(p.get("custom"));
            expect(custom.tc).to.equal(1);
            expect(custom.width).to.be.greaterThan(0);
            expect(custom.height).to.be.greaterThan(0);
            expect(p.get("origin")).to.not.be.null;
        });
    });

    it("builds /feedback/survey and /feedback/rating for the other types", () => {
        hp.haltAndClearStorage(() => {
            const inst = initMain();
            inst.feedback.presentWidget({ _id: "S1", type: "survey" });
            expect(widgetIframeUrl("S1").pathname).to.equal("/feedback/survey");
            inst.feedback.hideWidget();
            inst.feedback.presentWidget({ _id: "R1", type: "rating" });
            expect(widgetIframeUrl("R1").pathname).to.equal("/feedback/rating");
        });
    });

    it("does not inject an iframe for an invalid widget type", () => {
        hp.haltAndClearStorage(() => {
            const inst = initMain();
            inst.feedback.presentWidget({ _id: "BAD", type: "banner" });
            expect(widgetIframe("BAD")).to.be.null;
        });
    });
});
