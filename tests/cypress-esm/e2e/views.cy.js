/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/views.cy.js. One-to-one mapping:
//
//   legacy (shim)                 modern (createClient)
//   ---------------------------   ------------------------------------------------
//   Countly.init({...})           createClient({...}).use(events()).use(views())
//                                   .use(sessions()).use(orientation())
//   Countly.track_view(name)      client.views.startAutoStoppedView(name)   <-- the
//                                   new auto-stopped primitive: closes the prior
//                                   view (dur) then opens the new one. This is the
//                                   clean replacement for the old track_view that
//                                   the shim used to fake with stop()+start().
//   Countly.add_event(o)          client.events.track(o)
//   Countly.track_sessions()      client.sessions.begin()
//   Countly.end_session()         client.sessions.end()   <-- ending an active
//                                   session now closes the current auto-stopped
//                                   view in core (BusEvent.SESSION_ENDED), legacy
//                                   end_session → #reportViewDuration parity. No
//                                   facade needed.
//   test_mode / test_mode_eq      testMode / disableHeartbeatEventFold
//
// OMITTED: the legacy "Checks if UUID and secureRandom works as intended" test —
// it calls Countly._internals.generateUUID()/secureRandom(), which are NOT on the
// modern client/testUtils surface (only testUtils.isUUID exists). That remains a
// genuine API-not-exposed blocker, unrelated to view tracking.
//
// No assertion is loosened; check_view_event/check_event are the verbatim legacy
// commands. requireConsent is unset (default false) so all internal events record.
import { createClient, events, views, sessions, orientation } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        disableHeartbeatEventFold: true,
    }).use(events()).use(views()).use(sessions()).use(orientation());
    window.__cly = client;
}

// track_view → the auto-stopped primitive; end_session → sessions.end() (core
// now closes the current auto-stopped view on a real session end).
const trackView = (name) => client.views.startAutoStoppedView(name);
const endSession = () => client.sessions.end();

/**
 * Checks the cvid is the same for all events in [startIndex, endIndex) but ids
 * differ and pvid is undefined. Copied verbatim from tests/cypress/e2e/views.cy.js.
 */
function listIdChecker(expectedCvid, eventQ, startIndex, endIndex) {
    if (!endIndex || !startIndex || endIndex < startIndex) {
        cy.log("Wrong index information");
        return;
    }
    var i = startIndex;
    var lastIdList = [];
    while (i < endIndex) {
        expect(eventQ[i].cvid).to.equal(expectedCvid);
        expect(eventQ[i].pvid).to.be.undefined;
        if (lastIdList.length > 0) {
            expect(lastIdList.indexOf(eventQ[i].id)).to.equal(-1);
        }
        lastIdList.push(eventQ[i].id);
        i++;
    }
}

var pageNameOne = "test view page name1";
var pageNameTwo = "test view page name2";

describe("View ID tests ", () => {
    it("Checks if recording page view works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            trackView(pageNameOne);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_view_event(eq[0], pageNameOne, undefined, false);
            });
        });
    });
    it("Checks if recording timed page views with same name works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            trackView(pageNameOne);
            cy.wait(3000).then(() => {
                trackView(pageNameOne);
                cy.fetch_local_event_queue().then((eq) => {
                    cy.log(eq);
                    expect(eq.length).to.equal(3);
                    cy.check_view_event(eq[0], pageNameOne, undefined, false);
                    const id1 = eq[0].id;

                    cy.check_view_event(eq[1], pageNameOne, 3, false);
                    const id2 = eq[1].id;
                    assert.equal(id1, id2);

                    cy.check_view_event(eq[2], pageNameOne, undefined, true);
                    const id3 = eq[2].id;
                    const pvid = eq[2].pvid;
                    assert.equal(id1, pvid);
                    assert.notEqual(id3, pvid);
                });
            });
        });
    });
    it("Checks if recording timed page views with different name works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            trackView(pageNameOne);
            hp.waitFunction(hp.getTimestampMs(), 4000, 500, () => {
                trackView(pageNameTwo);
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(3);
                    cy.check_view_event(eq[0], pageNameOne, undefined, false);
                    const id1 = eq[0].id;

                    cy.check_view_event(eq[1], pageNameOne, 4, false);
                    const id2 = eq[1].id;
                    assert.equal(id1, id2);

                    cy.check_view_event(eq[2], pageNameTwo, undefined, true);
                    const id3 = eq[2].id;
                    const pvid = eq[2].pvid;
                    assert.equal(id1, pvid);
                    assert.notEqual(id3, pvid);
                });
            });
        });
    });

    it("Checks a sequence of events and page views", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            trackView("A");
            hp.events(client, ["[CLY]_view"]);
            client.events.track({ key: "A" });
            trackView("B");
            hp.events(client, ["[CLY]_view"]);

            client.events.track({ key: "B" });
            trackView("C");
            hp.events(client, ["[CLY]_view"]);
            client.events.track({ key: "C" });

            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(26);
                cy.log(eq);

                // event A and view A
                cy.check_view_event(eq[0], "A", undefined, false); // no pvid
                const idA = eq[0].id;
                listIdChecker(idA, eq, 1, 7); // internal events in view A
                cy.check_event(eq[7], { key: "A" }, undefined, idA); // cvid idA
                cy.check_view_event(eq[8], "A", 0, false); // no pvid

                // event B and view B
                cy.check_view_event(eq[9], "B", undefined, idA); // pvid idA
                const idB = eq[9].id;
                listIdChecker(idB, eq, 10, 16);
                cy.check_event(eq[16], { key: "B" }, undefined, idB);
                cy.check_view_event(eq[17], "B", 0, idA); // pvid idA

                // event C and view C
                cy.check_view_event(eq[18], "C", undefined, idB); // pvid idB
                const idC = eq[18].id;
                listIdChecker(idC, eq, 19, 25);
                cy.check_event(eq[25], { key: "C" }, undefined, idC);
            });
        });
    });

    it("Checks a sequence of events and page views, with events before first view", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            hp.events(client, ["[CLY]_view"]); // first events

            trackView("A");
            client.events.track({ key: "A" });
            trackView("B");
            hp.events(client, ["[CLY]_view"]);

            client.events.track({ key: "B" });
            trackView("C");
            hp.events(client, ["[CLY]_view"]);
            client.events.track({ key: "C" });

            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(26);
                cy.log(eq);

                listIdChecker("", eq, 0, 6); // internal events before view A

                cy.check_view_event(eq[6], "A", undefined, false);
                const idA = eq[6].id;
                cy.check_event(eq[7], { key: "A" }, undefined, idA);
                cy.check_view_event(eq[8], "A", 0, false);

                cy.check_view_event(eq[9], "B", undefined, idA);
                const idB = eq[9].id;
                listIdChecker(idB, eq, 10, 16);
                cy.check_event(eq[16], { key: "B" }, undefined, idB);
                cy.check_view_event(eq[17], "B", 0, idA);

                cy.check_view_event(eq[18], "C", undefined, idB);
                const idC = eq[18].id;
                listIdChecker(idC, eq, 19, 25);
                cy.check_event(eq[25], { key: "C" }, undefined, idC);
            });
        });
    });

    it("Checks a sequence of events and page views, with end_session, no session started", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            hp.events(client, ["[CLY]_view"]); // first events
            endSession(); // no session started must be ignored
            trackView("A");
            client.events.track({ key: "A" });

            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(8);
                cy.log(eq);

                listIdChecker("", eq, 0, 6);

                cy.check_view_event(eq[6], "A", undefined, false);
                const idA = eq[6].id;
                cy.check_event(eq[7], { key: "A" }, undefined, idA);
            });
        });
    });
    it("Checks a sequence of events and page views, with end_session, with session started", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.sessions.begin();
            hp.events(client, ["[CLY]_view"]); // first events
            endSession(); // no view started so must be ignored
            trackView("A");
            client.events.track({ key: "A" });

            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(9); // orientation added
                cy.log(eq);

                cy.check_event(eq[0], { key: "[CLY]_orientation" }, undefined, ""); // internal event

                listIdChecker("", eq, 1, 7);

                cy.check_view_event(eq[7], "A", undefined, false);
                const idA = eq[7].id;
                cy.check_event(eq[8], { key: "A" }, undefined, idA);
            });
        });
    });
    it("Checks a sequence of events and page views, with end_session, with session started and called after view", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.sessions.begin();
            hp.events(client, ["[CLY]_view"]); // first events
            trackView("A");
            endSession(); // closes view A
            client.events.track({ key: "A" });

            trackView("B");
            hp.events(client, ["[CLY]_view"]);

            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(17); // orientation added
                cy.log(eq);

                cy.check_event(eq[0], { key: "[CLY]_orientation" }, undefined, ""); // internal event

                listIdChecker("", eq, 1, 7);

                cy.check_view_event(eq[7], "A", undefined, false);
                const idA = eq[7].id;
                cy.check_view_event(eq[8], "A", 0, false);
                cy.check_event(eq[9], { key: "A" }, undefined, idA);

                cy.check_view_event(eq[10], "B", undefined, idA);
                const idB = eq[10].id;
                listIdChecker(idB, eq, 11, 17);
            });
        });
    });
});
