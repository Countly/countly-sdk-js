/* eslint-disable require-jsdoc */
//
// Shim-API port of the 26.1.3 feedback provided_url e2e. present_feedback_widget
// delegates to feedback.present, injecting a countly-surveys-wrapper-{id} iframe.
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function presentedIframeRawSrc() {
    Countly.present_feedback_widget({ _id: "widget123", type: "nps" });
    var wrapper = document.getElementById("countly-surveys-wrapper-widget123");
    expect(wrapper, "surveys wrapper should be created").to.exist;
    var iframe = wrapper.querySelector("iframe");
    expect(iframe, "surveys iframe should be created").to.exist;
    return iframe.getAttribute("src");
}

describe("Feedback widget provided_url (shim)", () => {
    afterEach(() => {
        document.querySelectorAll(".countly-surveys-wrapper, .countly-ratings-wrapper, #csbg").forEach((n) => n.remove());
    });

    it("sends the path prefix (path only, encoded) when the SDK url has one", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: "TEST_APP_KEY", url: "https://your.domain.count.ly/reverse-proxy/countly", test_mode: true, debug: true });
            var src = presentedIframeRawSrc();
            expect(src).to.include("provided_url=" + encodeURIComponent("/reverse-proxy/countly"));
            expect(src).to.not.include("provided_url=https");
        });
    });

    it("resolves the path prefix for a same-origin (relative) SDK url", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: "TEST_APP_KEY", url: "/reverse-proxy/countly", test_mode: true, debug: true });
            var src = presentedIframeRawSrc();
            expect(src).to.include("provided_url=" + encodeURIComponent("/reverse-proxy/countly"));
        });
    });

    it("omits provided_url entirely when the SDK url has no path prefix", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: "TEST_APP_KEY", url: "https://your.domain.count.ly", test_mode: true, debug: true });
            var src = presentedIframeRawSrc();
            expect(src).to.not.include("provided_url");
        });
    });
});
