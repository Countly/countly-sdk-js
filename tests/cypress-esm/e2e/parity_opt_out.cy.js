/* eslint-disable require-jsdoc */
//
// The npm client has no opt-out switch: its visitors opt out with consent.
// A visitor who opted out with countly-sdk-web, which stored `cly_ignore`,
// stays opted out when the site moves to createClient().
import { createClient, events } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const OPT_OUT = "TEST_APP_KEY/cly_ignore";
const eventObj = { key: "buy", count: 1, segmentation: { app_version: "1.0" } };

// Starts the client as the next page does, with what is stored.
function nextPage() {
    if (window.__cly) {
        window.__cly.destroy();
    }
    window.__cly = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        disableHeartbeatEventFold: true,
    }).use(events());
    window.__cly.events.track(eventObj);
}

describe("opt-out of countly-sdk-web in the npm client", () => {
    it("Has no opt-out switch", () => {
        hp.haltAndClearStorage(() => {
            nextPage();
            expect(["optOut", "optIn", "isOptedOut"].filter((name) => name in window.__cly)).to.deep.equal([]);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.map((e) => e.key)).to.deep.equal(["buy"]);
            });
        });
    });

    it("Records nothing on any page for a visitor who opted out with countly-sdk-web, until the site removes the stored entry", () => {
        hp.haltAndClearStorage(() => {
            window.localStorage.setItem(OPT_OUT, "true");
            nextPage();
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
                nextPage();
            });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0);
                window.localStorage.removeItem(OPT_OUT);
                nextPage();
            });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.map((e) => e.key)).to.deep.equal(["buy"]);
            });
        });
    });
});
