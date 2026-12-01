/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/internal_limits.cy.js. One-to-one SDK
// mapping (test logic/assertions unchanged):
//
//   legacy (shim)                          modern (createClient + plugins)
//   ------------------------------------   --------------------------------------------
//   Countly.init({...})                    createClient({...}).use(events()).use(views()).use(crashes()).use(users())
//   max_key_length / max_value_size / ...  behaviorSettings: { c: { lkl, lvs, lsv, lbc, ltlpt, ltl } }  (shim.js LIMIT_KEY_TO_SBS)
//   test_mode_eq: true                     testModeEq: true   (core heartbeat holds the event-fold so eq stays inspectable)
//   test_mode: true                        testMode: true     (request queue held, inspectable)
//   Countly.add_event(e)                   client.events.track(e)
//   Countly.track_pageview(name)           client.views.startAutoStoppedView(name)
//   Countly.add_log(msg)                   client.crashes.addBreadcrumb(msg)
//   Countly.log_error(err)                 client.crashes.report(err, undefined, { nonfatal: true })   (shim.js:612)
//   Countly.user_details(d)                client.users.set(d)
//   Countly.userData.set/set_once/...      client.users.setProperty/setOnce/...  (BATCH mode)
//   Countly.userData.save()                client.users.save()                   (flush one request)
//   cy.check_*_limit / cy.check_user_details / cy.check_custom_properties_limit  -> copied verbatim into the esm harness
//
// test 6 ("Checks if custom property limits works") was previously omitted as an
// SDK_GAP — legacy userData ACCUMULATES 9 operators into one save()d request,
// while modern users.* sent each immediately. It is now PORTED: the users plugin
// gained an opt-in BATCH mode (users({ batch: true })) so operator
// methods accumulate and save() flushes ONE user_details — matching legacy. See
// [[shim-hidden-divergences-userdata-changeid]].
import { createClient, events, views, crashes, users } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const limits = {
    key: 8,
    value: 8,
    segment: 3,
    breadcrumb: 2,
    line_thread: 3,
    line_length: 10
};

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testModeEq: true,
        testMode: true,
        enableConsoleLogging: true,
        // The 6 legacy max_* init keys fold into the SBS bootstrap channel
        // (shim.js LIMIT_KEY_TO_SBS): lkl/lvs/lsv/lbc/ltlpt/ltl.
        behaviorSettings: { c: {
            lkl: limits.key,
            lvs: limits.value,
            lsv: limits.segment,
            lbc: limits.breadcrumb,
            ltlpt: limits.line_thread,
            ltl: limits.line_length,
        } },
    // batch:true → userData operator methods accumulate; save() flushes ONE
    // user_details (legacy Countly.userData semantics, used by test 6). set()
    // (test 4's user_details path) stays immediate regardless of batch mode.
    }).use(events()).use(views()).use(crashes()).use(users({ batch: true }));
    window.__cly = client;
}
const error = {
    stack: "Lorem ipsum dolor sit amet,\n consectetur adipiscing elit, sed do eiusmod tempor\n incididunt ut labore et dolore magna\n aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.\n Duis aute irure dolor in reprehenderit in voluptate\n velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia\n deserunt mollit anim id\n est laborum."
};
const bread = {
    one: "log1",
    two: "log2",
    three: "log3",
    four: "log4",
    five: "log5 too many",
    six: "log6",
    seven: "log7"
};
const customEvent = {
    key: "Enter your key here",
    count: 1,
    segmentation: {
        "key of 1st seg": "Value of 1st seg",
        "key of 2nd seg": "Value of 2nd seg",
        "key of 3rd seg": "Value of 3rd seg",
        "key of 4th seg": "Value of 4th seg",
        "key of 5th seg": "Value of 5th seg"
    }
};
const viewName = "a very long page name";

const userDetail = {
    name: "Gottlob Frege",
    username: "Grundgesetze",
    email: "test@isatest.com",
    organization: "Bialloblotzsky",
    phone: "+4555999423",
    // Web URL pointing to user picture
    picture:
    "https://ih0.redbubble.net/image.276305970.7419/flat,550x550,075,f.u3.jpg",
    gender: "M",
    byear: 1848, // birth year
    custom: {
        "SEGkey 1st one": "SEGVal 1st one",
        "SEGkey 2st one": "SEGVal 2st one",
        "SEGkey 3st one": "SEGVal 3st one",
        "SEGkey 4st one": "SEGVal 4st one",
        "SEGkey 5st one": "SEGVal 5st one"
    }
};

const customProperties = {
    set: ["name of a character", "Bertrand Arthur William Russell"],
    set_once: ["A galaxy far far away", "Called B48FF"],
    increment_by: ["byear", 123456789012345],
    multiply: ["byear", 2345678901234567],
    max: ["byear", 3456789012345678],
    min: ["byear", 4567890123456789],
    push: ["gender", "II Fernando Valdez"],
    push_unique: ["gender", "III Fernando Valdez"],
    pull: ["gender", "III Fernando Valdez"]
};

describe("Internal limit tests ", () => {
    it("Checks if custom event limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track(customEvent);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_custom_event_limit(eq[0], customEvent, limits);
            });
        });
    });
    it("Checks if view event limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.views.startAutoStoppedView(viewName);
            cy.fetch_local_event_queue().then((eq) => { // TODO: when view event is truncated we provide cvid instead of pvid. fix this
                cy.log(eq);
                expect(eq.length).to.equal(1);
                cy.check_view_event_limit(eq[0], viewName, limits);
                expect(eq[0].id).to.be.ok;
                expect(eq[0].id.length).to.equal(21);
                expect(eq[0].pvid).to.equal("");
            });
        });
    });
    it("Checks if view event limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.crashes.addBreadcrumb(bread.one);
            client.crashes.addBreadcrumb(bread.two);
            client.crashes.addBreadcrumb(bread.three);
            client.crashes.addBreadcrumb(bread.four);
            client.crashes.addBreadcrumb(bread.five);
            client.crashes.addBreadcrumb(bread.six);
            client.crashes.addBreadcrumb(bread.seven);
            client.crashes.report(error, undefined, { nonfatal: true });
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_error_limit(rq[0], limits);
            });
        });
    });
    it("Checks if user detail limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.set(userDetail);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetail, limits);
            });
        });
    });
    it("Checks if custom property limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            // Batch mode (users({ batch:true })): each operator accumulates; save()
            // flushes ONE user_details — the legacy Countly.userData contract.
            client.users.setProperty(customProperties.set[0], customProperties.set[1]); // set custom property
            client.users.setOnce({ [customProperties.set_once[0]]: customProperties.set_once[1] }); // set only if not set
            client.users.inc(customProperties.increment_by[0], customProperties.increment_by[1]); // increment by value
            client.users.mul(customProperties.multiply[0], customProperties.multiply[1]); // multiply by value
            client.users.max(customProperties.max[0], customProperties.max[1]); // max of current/provided
            client.users.min(customProperties.min[0], customProperties.min[1]); // min of current/provided
            client.users.push(customProperties.push[0], customProperties.push[1]); // append to array
            client.users.pushUnique(customProperties.push_unique[0], customProperties.push_unique[1]); // append unique
            client.users.pull(customProperties.pull[0], customProperties.pull[1]); // remove from array
            client.users.save();
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_custom_properties_limit(rq[0], customProperties, limits);
            });
        });
    });
});
