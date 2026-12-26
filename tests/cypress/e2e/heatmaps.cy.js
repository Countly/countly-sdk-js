// TODO: click and scrolls tests but scrolls first, with html files

/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var { SDK_VERSION } = require("../../modules/Constants.js");
var hp = require("../support/helper");
const clickX = 20;
const clickY = 20;

function click_check(segmentation, offX, offY) {
    expect(segmentation.domain).to.be.ok;
    expect(segmentation.type).to.equal("click");
    expect(segmentation.height).to.be.ok;
    expect(segmentation.view).to.be.ok;
    expect(segmentation.width).to.be.ok;
    expect(segmentation.x).to.be.above(clickX + offX - 2);
    expect(segmentation.x).to.be.below(clickX + offX + 2);
    expect(segmentation.y).to.be.above(clickY + offY - 2);
    expect(segmentation.y).to.be.below(clickY + offY + 2);
}

/**
 * Runs code as a script in the head runs: the page has no body yet
 * @param {Function} run - the code
 * @returns {Error|null} the error the code threw, or null
 */
function withoutBody(run) {
    Object.defineProperty(document, "body", { configurable: true, value: null });
    try {
        run();
        return null;
    }
    catch (error) {
        return error;
    }
    finally {
        delete document.body;
    }
}

/**
 * The scroll events in a request queue
 * @param {Object[]} rq - request queue
 * @returns {Object[]} scroll events
 */
function recordedScrolls(rq) {
    const events = rq.filter((req) => req.events).flatMap((req) => JSON.parse(req.events));
    return events.filter((event) => event.key === "[CLY]_action" && event.segmentation.type === "scroll");
}

describe("Browser heatmap tests, scrolls", () => {
    it("Check if scrolls are sent if page url changes, multi page", () => {
        cy.visit("./tests/cypress/fixtures/scroll_test.html");
        cy.scrollTo("bottom");
        cy.visit("./tests/cypress/fixtures/scroll_test_2.html");
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                cy.log(rq);
                // There should be 5 requests: session -> event batch 1 -> session_duration -> event batch 2, which the first page
                // flushed when it was left -> event batch 3 of the second page
                expect(rq.length).to.equal(5);
                const beginSessionReq = rq[0];
                const eventBatch1 = JSON.parse(rq[1].events);
                const sessionDurationReq = rq[2];
                const eventBatch2 = JSON.parse(rq[3].events).concat(JSON.parse(rq[4].events));

                // 1st req
                cy.check_session(beginSessionReq, undefined, undefined, hp.appKey);

                // 2nd req
                expect(eventBatch1.length).to.equal(2);
                expect(eventBatch1[0].key).to.equal("[CLY]_orientation");
                expect(eventBatch1[0].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch1[1], "/tests/cypress/fixtures/scroll_test.html", undefined, false); // start view

                // 3rd object of the req queue should be about session extension, also input the expected duration range, we expect 0 here so we enter a value lower than that but not deviated more than 1
                cy.check_session(sessionDurationReq, -0.5, undefined);

                // 4th object of the queue should be events in the queue, there must be 4 of them
                expect(eventBatch2.length).to.equal(4);
                cy.check_view_event(eventBatch2[0], "/tests/cypress/fixtures/scroll_test.html", 0, false); // end view
                cy.check_scroll_event(eventBatch2[1]);
                expect(eventBatch2[2].key).to.equal("[CLY]_orientation");
                expect(eventBatch2[2].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch2[3], "/tests/cypress/fixtures/scroll_test_2.html", undefined, false); // new page
            });
        });
    });
    it("Check if scrolls are sent if for single page apps/sites", () => {
        cy.visit("./tests/cypress/fixtures/scroll_test_3.html");
        // TODO: gave exact coordinates and check those exact coordinates are recorded or not for scrolls
        cy.scrollTo("bottom");
        // click button that triggers view change
        cy.get("#b1").click();
        cy.scrollTo("bottom");
        // click button that triggers view change
        cy.get("#b2").click();
        // There should be 3 requests: session -> event batch 1 -> event batch 2
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                expect(rq.length).to.equal(3);

                cy.check_session(rq[0], undefined, undefined, hp.appKey);

                const eventBatch1 = JSON.parse(rq[1].events); // 0 is orientation, 1 is view
                expect(eventBatch1[0].key).to.equal("[CLY]_orientation");
                expect(eventBatch1[0].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch1[1], "/tests/cypress/fixtures/scroll_test_3.html", undefined, false);

                const eventBatch2 = JSON.parse(rq[2].events); // 0 is view, 1 is scroll, 2 is view, 3 is scroll
                cy.check_scroll_event(eventBatch2[0]);
                cy.check_view_event(eventBatch2[1], "/tests/cypress/fixtures/scroll_test_3.html", 0, false);
                cy.check_view_event(eventBatch2[2], "v1", undefined, true);
                cy.check_scroll_event(eventBatch2[3]);
                cy.check_view_event(eventBatch2[4], "v1", 0, true);
                cy.check_view_event(eventBatch2[5], "v2", undefined, true);
            });
        });
    });
});
describe("Browser heatmap tests, clicks", () => {
    it("Check if the clicks are send", () => {
        cy.visit("./tests/cypress/fixtures/click_test.html");
        cy.get("#click").click(clickX, clickY);
        // There should be 3 requests: session -> event batch 1 -> event batch 2
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                cy.log(rq);
                expect(rq.length).to.equal(3);
                const beginSessionReq = rq[0];
                const eventBatch1 = JSON.parse(rq[1].events);
                const eventBatch2 = JSON.parse(rq[2].events);

                // 1st req
                cy.check_session(beginSessionReq, undefined, undefined, hp.appKey);

                // 2nd req
                expect(eventBatch1.length).to.equal(2);
                expect(eventBatch1[0].key).to.equal("[CLY]_orientation");
                expect(eventBatch1[0].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch1[1], "/tests/cypress/fixtures/click_test.html", undefined, false); // start view

                // 3rd req
                expect(eventBatch2[0].key).to.equal("[CLY]_action");
                cy.check_commons(eventBatch2[0]);
                const seg = eventBatch2[0].segmentation;
                click_check(seg, 8, 8);
            });
        });
    });
    it("Check if the DOM restriction works if non targeted child clicked", () => {
        cy.visit("./tests/cypress/fixtures/click_test.html?dom=click2");
        // this click must be ignored as it is not click2
        cy.get("#click").click(clickX, clickY);
        // There should be 2 requests: session -> event batch 1
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                cy.log(rq);
                expect(rq.length).to.equal(2);
                const beginSessionReq = rq[0];
                const eventBatch1 = JSON.parse(rq[1].events);

                // 1st req
                cy.check_session(beginSessionReq, undefined, undefined, hp.appKey);

                // 2nd req
                expect(eventBatch1.length).to.equal(2);
                expect(eventBatch1[0].key).to.equal("[CLY]_orientation");
                expect(eventBatch1[0].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch1[1], "/tests/cypress/fixtures/click_test.html", undefined, false); // start view
            });
        });
    });
    it("Check if the DOM restriction works only the child is clicked", () => {
        cy.visit("./tests/cypress/fixtures/click_test.html?dom=click2");
        // only click2 must be perceived
        cy.get("#click").click(clickX, clickY);
        cy.get("#click2").click(clickX, clickY);
        cy.get("#click3").click(clickX, clickY);
        hp.waitFunction(hp.getTimestampMs(), 1000, 100, () => {
            // There should be 3 requests: session -> event batch 1 -> event batch 2
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                cy.log(rq);
                expect(rq.length).to.equal(3);
                const beginSessionReq = rq[0];
                const eventBatch1 = JSON.parse(rq[1].events);
                const eventBatch2 = JSON.parse(rq[2].events);

                // 1st req
                cy.check_session(beginSessionReq, undefined, undefined, hp.appKey);

                // 2nd req
                expect(eventBatch1.length).to.equal(2);
                expect(eventBatch1[0].key).to.equal("[CLY]_orientation");
                expect(eventBatch1[0].segmentation.mode).to.be.ok;
                cy.check_view_event(eventBatch1[1], "/tests/cypress/fixtures/click_test.html", undefined, false); // start view

                // 3rd req
                expect(eventBatch2[0].key).to.equal("[CLY]_action");
                cy.check_commons(eventBatch2[0]);
                const seg = eventBatch2[0].segmentation;
                click_check(seg, 80, 8);
            });
        });
    });
});
describe("Browser heatmap tests, page hide and overlay", () => {
    it("Records a single-page app's scroll depth under the address and size of the page that was scrolled, after the app moved to the next page", () => {
        cy.visit("./tests/cypress/fixtures/scroll_spa_route.html");
        cy.scrollTo(0, 1500);
        cy.wait(300);
        cy.window().then((win) => {
            win.goToShortPage();
        });
        // the heartbeat moves the events into a request, which waits up to a second for the user agent client hints
        cy.wait(2500);
        cy.fetch_local_request_queue(hp.appKey).then((rq) => {
            const events = rq.filter((req) => req.events).flatMap((req) => JSON.parse(req.events));
            const scrolls = events.filter((event) => event.key === "[CLY]_action" && event.segmentation.type === "scroll");
            expect(scrolls.length).to.equal(1);
            expect(scrolls[0].segmentation.view).to.equal("/tests/cypress/fixtures/scroll_spa_route.html");
            expect(scrolls[0].segmentation.height).to.be.at.least(4000);
            expect(scrolls[0].segmentation.y).to.be.at.least(1500);
        });
    });
    it("Records the scroll depth when the page is hidden, as phone browsers often fire no beforeunload", () => {
        cy.visit("./tests/cypress/fixtures/scroll_test.html");
        cy.scrollTo("bottom");
        cy.window().then((win) => {
            win.dispatchEvent(new win.PageTransitionEvent("pagehide", { persisted: false }));
        });
        cy.fetch_local_request_queue(hp.appKey).then((rq) => {
            const events = rq.filter((req) => req.events).flatMap((req) => JSON.parse(req.events));
            const scrolls = events.filter((event) => event.key === "[CLY]_action" && event.segmentation.type === "scroll");
            expect(scrolls.length).to.equal(1);
            cy.check_scroll_event(scrolls[0]);
        });
    });
    it("Starts from a script in the head, before the page has a body, without an error in that script, and records the size the page has later", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true });
            const thrown = withoutBody(() => Countly.track_scrolls());
            expect(thrown).to.equal(null);
            window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                const scrolls = recordedScrolls(rq);
                expect(scrolls.length).to.equal(1);
                expect(scrolls[0].segmentation.height).to.be.at.least(document.body.scrollHeight);
            });
        });
    });
    it("Records the scroll depth of a page that is left before it has a body, without an error", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true });
            const thrown = withoutBody(() => {
                Countly.track_scrolls();
                window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
            });
            expect(thrown).to.equal(null);
            cy.fetch_local_request_queue(hp.appKey).then((rq) => {
                expect(recordedScrolls(rq).length).to.equal(1);
            });
        });
    });
    it("Opens the heatmap overlay from the #cly: URL hash, where the browser percent-encodes the JSON, with the script of this SDK version", () => {
        const overlay = { token: "token_from_hash", purpose: "heatmap", url: "https://your.domain.count.ly", app_key: hp.appKey };
        hp.haltAndClearStorage(() => {
            window.location.hash = "#cly:" + JSON.stringify(overlay);
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true });
            const storedToken = window.localStorage.getItem(hp.appKey + "/cly_old_token");
            const script = document.querySelector("script[src*='/views/heatmap.js']");
            history.replaceState(null, "", window.location.pathname + window.location.search);
            expect(storedToken).to.equal("token_from_hash");
            expect(script.getAttribute("src")).to.equal("https://your.domain.count.ly/views/heatmap.js?v=" + SDK_VERSION);
        });
    });
});
