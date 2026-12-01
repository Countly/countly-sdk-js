/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/user_details.cy.js. One-to-one SDK mapping
// (test logic/assertions unchanged):
//
//   legacy (shim)                          modern (createClient + plugins)
//   ------------------------------------   --------------------------------------------
//   Countly.init({...})                    createClient({...}).use(events()).use(users({ batch: true }))
//   test_mode_eq: true                     testModeEq: true   (hold the heartbeat event-fold)
//   test_mode: true                        testMode: true     (hold the request queue)
//   Countly.user_details(obj)              client.users.set(obj)                (immediate, object path)
//   Countly.add_event(e)                   client.events.track(e)
//   Countly.userData.set(k, v)             client.users.setProperty(k, v)       \
//   Countly.userData.unset(k)              client.users.setProperty(k, '')       |
//   Countly.userData.set_once(k, v)        client.users.setOnce({ [k]: v })      |
//   Countly.userData.increment(k)          client.users.inc(k)                   | BATCH mode:
//   Countly.userData.increment_by(k, n)    client.users.inc(k, n)                | each accumulates
//   Countly.userData.multiply(k, n)        client.users.mul(k, n)                | into one pending
//   Countly.userData.max(k, n)             client.users.max(k, n)                | custom block;
//   Countly.userData.min(k, n)             client.users.min(k, n)                | save() flushes
//   Countly.userData.push(k, v)            client.users.push(k, v)               | ONE user_details
//   Countly.userData.push_unique(k, v)     client.users.pushUnique(k, v)         |
//   Countly.userData.pull(k, v)            client.users.pull(k, v)               |
//   Countly.userData.save()                client.users.save()                  /
//
// Two divergences this spec exercised, both now fixed in the core so all 28 tests
// port 1:1 (see [[shim-hidden-divergences-userdata-changeid]]):
//   - userData accumulator (was SDK_GAP): closed by opt-in `users({ batch: true })`
//     — operators accumulate, save() flushes ONE user_details.
//   - request-path event pre-fold: the users plugin now folds the buffered event
//     queue BEFORE emitting a user_details (set + save), so rq=[events,
//     user_details] — matching the legacy shim's user_details/save.
// userDetailObj + check_user_details are shared from the esm harness.
import { createClient, events, users } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testModeEq: true,
        testMode: true,
    }).use(events()).use(users({ batch: true }));
    window.__cly = client;
}

const userDetailObj = hp.userDetailObj;

// an event object to use
const eventObj = {
    key: "in_app_purchase",
    count: 3,
    sum: 2.97,
    dur: 300,
    segmentation: {
        app_version: "1.0",
        country: "Tahiti"
    }
};

describe("User details tests ", () => {
    it("Checks if user detail recording works (normal flow)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.set(userDetailObj);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetailObj);
            });
        });
    });
    it("Checks if user detail recording works (events are flushed)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => { // event should be in event queue
                expect(eq.length).to.equal(1);
                cy.check_event(eq[0], eventObj, undefined, false);
            });
            cy.wait(300).then(() => {
                client.users.set(userDetailObj);
                cy.fetch_local_request_queue().then((rq) => { // events and user details must be here
                    expect(rq.length).to.equal(2);
                    cy.check_event(JSON.parse(rq[0].events)[0], eventObj, undefined, false);
                    cy.check_user_details(rq[1], userDetailObj);
                });
                cy.fetch_local_event_queue().then((eq) => { // event queue should be empty
                    expect(eq.length).to.equal(0);
                });
            });
        });
    });
    it("Checks if custom detail recording works (set)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", "value");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.equal("value");
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (set, array)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", ["value"]);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql(["value"]); // eql is deepequal
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (unset)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", ""); // unset works by sending an empty string with the key
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.equal("");
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (set_once)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setOnce({ key: "value" });
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $setOnce: "value" });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (increment)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.inc("key");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $inc: 1 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (increment_by, + number )", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.inc("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $inc: 10 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (increment_by, - number )", () => { // TODO: Investigate
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.inc("key", -10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $inc: -10 }); // eql is deepequal
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (increment_by, string)", () => { // TODO: Investigate
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.inc("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $inc: "10" });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (multiply, + number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.mul("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $mul: 10 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (multiply, - number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.mul("key", -10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $mul: -10 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (multiply, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.mul("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $mul: "10" });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (max, number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.max("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $max: 10 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (max, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.max("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $max: "10" });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (min, number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.min("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $min: 10 });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (min, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.min("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $min: "10" });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (push, number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.push("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $push: [10] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (push, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.push("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $push: ["10"] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (push_unique, number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.pushUnique("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $addToSet: [10] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (push_unique, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.pushUnique("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $addToSet: ["10"] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (pull, number)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.pull("key", 10);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $pull: [10] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if custom detail recording works (pull, string)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.pull("key", "10");
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(custom.key).to.eql({ $pull: ["10"] });
                    expect(Object.keys(custom).length).to.equal(1);
                });
            });
        });
    });
    it("Checks if all custom detail recording works together", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", "value");
            client.users.setProperty("key2", ""); // unset
            client.users.setOnce({ key3: 1 });
            client.users.inc("key4");
            client.users.inc("key5", 2);
            client.users.mul("key6", 3);
            client.users.max("key7", 4);
            client.users.min("key8", 5);
            client.users.push("key9", 6);
            client.users.pushUnique("key10", 7);
            client.users.pull("key11", 8);
            client.users.save();
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(Object.keys(custom).length).to.equal(11);
                    expect(custom.key).to.equal("value");
                    expect(custom.key2).to.equal("");
                    expect(custom.key3).to.eql({ $setOnce: 1 });
                    expect(custom.key4).to.eql({ $inc: 1 });
                    expect(custom.key5).to.eql({ $inc: 2 });
                    expect(custom.key6).to.eql({ $mul: 3 });
                    expect(custom.key7).to.eql({ $max: 4 });
                    expect(custom.key8).to.eql({ $min: 5 });
                    expect(custom.key9).to.eql({ $push: [6] });
                    expect(custom.key10).to.eql({ $addToSet: [7] });
                    expect(custom.key11).to.eql({ $pull: [8] });
                });
            });
        });
    });
    it("Checks if all custom detail recording works together (early save)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", "value");
            client.users.setProperty("key2", ""); // unset
            client.users.setOnce({ key3: 1 });
            client.users.inc("key4");
            client.users.save();
            client.users.inc("key5", 2);
            client.users.mul("key6", 3);
            client.users.max("key7", 4);
            client.users.min("key8", 5);
            client.users.push("key9", 6);
            client.users.pushUnique("key10", 7);
            client.users.pull("key11", 8);
            hp.waitFunction(hp.getTimestampMs(), 300, 100, () => {
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(1);
                    const custom = JSON.parse(rq[0].user_details).custom;
                    expect(Object.keys(custom).length).to.equal(4);
                    expect(custom.key).to.equal("value");
                    expect(custom.key2).to.equal("");
                    expect(custom.key3).to.eql({ $setOnce: 1 });
                    expect(custom.key4).to.eql({ $inc: 1 });
                });
            });
        });
    });
    it("Checks if all custom detail recording wont works without save", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.users.setProperty("key", "value");
            client.users.setProperty("key2", ""); // unset
            client.users.setOnce({ key3: 1 });
            client.users.inc("key4");
            client.users.inc("key5", 2);
            client.users.mul("key6", 3);
            client.users.max("key7", 4);
            client.users.min("key8", 5);
            client.users.push("key9", 6);
            client.users.pushUnique("key10", 7);
            client.users.pull("key11", 8);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });
    it("Checks all custom detail recording, event flush (with save)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => { // event should be in event queue
                expect(eq.length).to.equal(1);
                cy.check_event(eq[0], eventObj, undefined, false);
            });
            cy.wait(300).then(() => {
                client.users.setProperty("key", "value");
                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(0);
                });
                cy.fetch_local_event_queue().then((eq) => { // event should be in event queue
                    expect(eq.length).to.equal(1);
                    cy.check_event(eq[0], eventObj, undefined, false);
                });
            });
        });
    });
    it("Checks all custom detail recording, event flush (without save)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.events.track(eventObj);
            cy.fetch_local_event_queue().then((eq) => { // event should be in event queue
                expect(eq.length).to.equal(1);
                cy.check_event(eq[0], eventObj, undefined, false);
            });
            cy.wait(300).then(() => {
                client.users.setProperty("key", "value");
                client.users.save();

                cy.fetch_local_request_queue().then((rq) => {
                    expect(rq.length).to.equal(2);
                    cy.check_event(JSON.parse(rq[0].events)[0], eventObj, undefined, false);
                    const custom = JSON.parse(rq[1].user_details).custom;
                    expect(Object.keys(custom).length).to.equal(1);
                    expect(custom.key).to.equal("value");
                });
                cy.fetch_local_event_queue().then((eq) => {
                    expect(eq.length).to.equal(0);
                });
            });
        });
    });
});
