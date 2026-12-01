/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of the 26.1.3 feedback provided_url e2e. present injects a
// countly-{surveys|ratings}-wrapper-{id} iframe; we assert the raw src attribute.
import { createClient, feedback } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

function initWithUrl(url) {
    return createClient({ appKey: "TEST_APP_KEY", url, testMode: true }).use(feedback());
}
function presentedIframeRawSrc(client) {
    client.feedback.presentWidget({ _id: "widget123", type: "nps" });
    const wrapper = document.getElementById("countly-surveys-wrapper-widget123");
    expect(wrapper, "surveys wrapper should be created").to.exist;
    const iframe = wrapper.querySelector("iframe");
    expect(iframe, "surveys iframe should be created").to.exist;
    return iframe.getAttribute("src");
}

describe("Feedback widget provided_url (modern ESM)", () => {
    afterEach(() => {
        document.querySelectorAll(".countly-surveys-wrapper, .countly-ratings-wrapper, #csbg").forEach((n) => n.remove());
    });

    it("sends the path prefix (path only, encoded) when the SDK url has one", () => {
        hp.haltAndClearStorage(() => {
            const src = presentedIframeRawSrc(initWithUrl("https://your.domain.count.ly/reverse-proxy/countly"));
            expect(src).to.include("provided_url=" + encodeURIComponent("/reverse-proxy/countly"));
            expect(src).to.not.include("provided_url=https");
        });
    });

    it("resolves the path prefix for a same-origin (relative) SDK url", () => {
        hp.haltAndClearStorage(() => {
            const src = presentedIframeRawSrc(initWithUrl("/reverse-proxy/countly"));
            expect(src).to.include("provided_url=" + encodeURIComponent("/reverse-proxy/countly"));
        });
    });

    it("omits provided_url entirely when the SDK url has no path prefix", () => {
        hp.haltAndClearStorage(() => {
            const src = presentedIframeRawSrc(initWithUrl("https://your.domain.count.ly"));
            expect(src).to.not.include("provided_url");
        });
    });
});
