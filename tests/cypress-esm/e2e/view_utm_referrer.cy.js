/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/view_utm_referrer.cy.js.
//
// GROUP A (view UTM/referrer enrichment): the legacy shim's track_pageview merged
// the fresh UTM tags (client.utm.freshTags) + a usable document.referrer into the
// open view's segmentation. Per the maintainer decision this behavior was moved
// INTO the modern views plugin (src/plugins/views/index.js emitOpen), so a plain
// client.views.startAutoStoppedView(name) now enriches natively — the spec drives
// the modern method directly (no re-implementation in the spec/harness).
//
// GROUP B (isReferrerUsable): now barrel-exported from the browser entry, called
// directly (== legacy Countly._internals.isReferrerUsable).
//
//   legacy                                  modern
//   -------------------------------------   -----------------------------------------
//   Countly.init({ utm, getSearchQuery })   createClient({...getSearchQuery}).use(utm({tags:utm}))...
//   Countly.track_view(name)                client.views.startAutoStoppedView(name)
//   Countly._internals.isReferrerUsable(x)  isReferrerUsable(x[, ignoreReferrers])
import { createClient, metrics, events, views, users, utm, isReferrerUsable } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

function init(appKey, searchQuery, utmStuff) {
    const client = createClient({
        appKey,
        url: "https://your.domain.count.ly",
        testMode: true,
        testModeEq: true,
        getSearchQuery: function() { return searchQuery; },
    }).use(metrics()).use(events()).use(views()).use(users()).use(utm({ tags: utmStuff }));
    window["__cly_" + appKey] = client;
    window.__cly = client;
    return client;
}

const pageNameOne = "test view page name1";
const pageNameTwo = "test view page name2";

describe("View with utm and referrer tests ", () => {
    it("Checks if a single default utm tag is at view segmentation", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "?utm_source=hehe", undefined);
            client.views.startAutoStoppedView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, "hehe", undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, "hehe", "", "", "", "");
            });
        });
    });

    it("Checks if a single default utm tag is at view segmentation of both views", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "utm_source=hehe", undefined);
            client.views.startAutoStoppedView(pageNameOne);
            client.views.startAutoStoppedView(pageNameTwo);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, "hehe", undefined, undefined, undefined, undefined);
                cy.check_view_event(eq[1], pageNameOne, 0, false); // end of view 1
                hp.validateDefaultUtmTags(eq[1].segmentation, undefined, undefined, undefined, undefined, undefined);
                cy.check_view_event(eq[2], pageNameTwo, undefined, true); // second view
                hp.validateDefaultUtmTags(eq[2].segmentation, "hehe", undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.referrer).to.eq(undefined);
                expect(eq[1].segmentation.referrer).to.eq(undefined);
                expect(eq[2].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, "hehe", "", "", "", "");
                expect(rq.length).to.eq(1);
            });
        });
    });

    it("Checks if default utm tags appear in view", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "?utm_source=hehe&utm_medium=hehe1&utm_campaign=hehe2&utm_term=hehe3&utm_content=hehe4", undefined);
            client.views.startAutoStoppedView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, "hehe", "hehe1", "hehe2", "hehe3", "hehe4");
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, "hehe", "hehe1", "hehe2", "hehe3", "hehe4");
            });
        });
    });

    it("Checks if a single custom utm tag appears in view", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "?utm_aa=hehe", { aa: true, bb: true });
            client.views.startAutoStoppedView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, undefined, undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.utm_aa).to.eq("hehe");
                expect(eq[0].segmentation.utm_bb).to.eq(undefined);
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, undefined, undefined, undefined, undefined, undefined);
                expect(custom.utm_aa).to.eq("hehe");
                expect(custom.utm_bb).to.eq("");
            });
        });
    });

    it("Checks if multiple custom utm tags appears in view", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "utm_aa=hehe&utm_bb=hoho", { aa: true, bb: true });
            client.views.startAutoStoppedView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, undefined, undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.utm_aa).to.eq("hehe");
                expect(eq[0].segmentation.utm_bb).to.eq("hoho");
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, undefined, undefined, undefined, undefined, undefined);
                expect(custom.utm_aa).to.eq("hehe");
                expect(custom.utm_bb).to.eq("hoho");
            });
        });
    });

    it("Checks if extra custom utm tags are ignored in view", () => {
        hp.haltAndClearStorage(() => {
            const client = init("TEST_APP_KEY", "?utm_aa=hehe&utm_bb=hoho&utm_cc=ignore", { aa: true, bb: true });
            client.views.startAutoStoppedView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, undefined, undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.utm_aa).to.eq("hehe");
                expect(eq[0].segmentation.utm_bb).to.eq("hoho");
                expect(eq[0].segmentation.utm_cc).to.eq(undefined);
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, undefined, undefined, undefined, undefined, undefined);
                expect(custom.utm_aa).to.eq("hehe");
                expect(custom.utm_bb).to.eq("hoho");
                expect(custom.utm_cc).to.eq(undefined);
            });
        });
    });

    it("Checks if utm tag appears in segmentation in multi instancing", () => {
        hp.haltAndClearStorage(() => {
            const C1 = init("TEST_APP_KEY", "?utm_source=hehe", undefined);
            C1.views.startAutoStoppedView(pageNameOne);
            const C2 = init("Countly_2", "utm_ss=hehe2", { ss: true });
            C2.views.startAutoStoppedView(pageNameOne);
            window.__cly = C1;

            cy.fetch_local_event_queue("TEST_APP_KEY").then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, "hehe", undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
            cy.fetch_local_request_queue("TEST_APP_KEY").then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, "hehe", "", "", "", "");
            });

            cy.fetch_local_event_queue("Countly_2").then((eq) => {
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
                hp.validateDefaultUtmTags(eq[0].segmentation, undefined, undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.utm_ss).to.eq("hehe2");
                expect(eq[0].segmentation.referrer).to.eq(undefined);
            });
        });
    });

    it("Check if referrer is recorded correctly", () => {
        cy.visit("./tests/cypress-esm/fixtures/referrer.html", {
            onBeforeLoad(win) {
                Object.defineProperty(win.document, "referrer", {
                    configurable: true,
                    get() { return "http://www.baidu.com"; },
                });
            },
        });
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            cy.fetch_local_event_queue().then((eq) => {
                hp.validateDefaultUtmTags(eq[0].segmentation, undefined, undefined, undefined, undefined, undefined);
                expect(eq[0].segmentation.utm_aa).to.eq("hehe");
                expect(eq[0].segmentation.utm_bb).to.eq(undefined);
                expect(eq[0].segmentation.referrer).to.eq("http://www.baidu.com");
            });
            cy.fetch_local_request_queue().then((rq) => {
                const custom = JSON.parse(rq[0].user_details).custom;
                hp.validateDefaultUtmTags(custom, undefined, undefined, undefined, undefined, undefined);
                expect(custom.utm_aa).to.eq("hehe");
                expect(custom.utm_bb).to.eq(undefined);
            });
        });
    });
});

describe("isReferrerUsable tests", () => {
    it("should return false if document.referrer is undefined", () => {
        expect(isReferrerUsable(undefined)).to.eq(false);
    });

    it("should return false if document.referrer is null", () => {
        expect(isReferrerUsable(null)).to.eq(false);
    });

    it("should return false if document.referrer is an empty string", () => {
        expect(isReferrerUsable("")).to.eq(false);
    });

    it("should return false if the referrer is the same as the current hostname", () => {
        expect(isReferrerUsable("http://localhost:3000")).to.eq(false);
    });

    it("should return false if the referrer is not a valid URL", () => {
        expect(isReferrerUsable("invalid-url")).to.eq(false);
    });

    it("should return false if the referrer is in the ignore list", () => {
        expect(isReferrerUsable("http://example.com/something", ["http://example.com"])).to.eq(false);
    });

    it("should return true if the referrer is valid and not in the ignore list", () => {
        expect(isReferrerUsable("http://example.com/path")).to.eq(true);
    });
});
