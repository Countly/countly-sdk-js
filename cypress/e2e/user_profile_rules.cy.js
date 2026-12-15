/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

/**
 * Starts the SDK with the requests kept in the queue; without a heartbeat only save() and the other save points send
 * the pending profile changes
 * @param {Boolean} heartbeat - whether the heartbeat runs
 */
function initKeeping(heartbeat) {
    if (!heartbeat) {
        Countly.noHeartBeat = true;
    }
    Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://example.count.ly", test_mode: true });
}

/**
 * The user_details of the waiting requests, once the client hints let new requests into the queue (within a second)
 * @param {Function} check - called with the parsed user_details values
 */
function afterQueue(check) {
    cy.wait(1500).then(() => check(hp.waitingQueues().requestQ.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details))));
}

describe("User profile changes wait for save and are combined", () => {
    it("user_details waits for save instead of sending at once", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.user_details({ name: "Jane" });
            afterQueue((details) => {
                expect(details, "nothing sent before save").to.have.length(0);
                Countly.userData.save();
            });
            afterQueue((details) => {
                expect(details).to.deep.equal([{ name: "Jane" }]);
            });
        });
    });

    it("sends the profile fields and the custom changes together in one request", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.set("plan", "pro");
            Countly.user_details({ name: "Jane" });
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([{ name: "Jane", custom: { plan: "pro" } }]);
            });
        });
    });

    it("saves the pending changes on the heartbeat", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(true);
            Countly.userData.set("plan", "pro");
            Countly.user_details({ email: "jane@example.com" });
            afterQueue((details) => {
                expect(details).to.deep.equal([{ email: "jane@example.com", custom: { plan: "pro" } }]);
            });
        });
    });

    it("saves the pending changes when the page is left", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.set("plan", "pro");
            window.dispatchEvent(new Event("pagehide"));
            afterQueue((details) => {
                expect(details).to.deep.equal([{ custom: { plan: "pro" } }]);
            });
        });
    });

    it("combines the same modifier on one key", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.increment("score");
            Countly.userData.increment_by("score", 5);
            Countly.userData.multiply("factor", 2);
            Countly.userData.multiply("factor", 3);
            Countly.userData.max("best", 3);
            Countly.userData.max("best", 9);
            Countly.userData.min("lowest", 3);
            Countly.userData.min("lowest", 1);
            Countly.userData.set_once("first", "a");
            Countly.userData.set_once("first", "b");
            Countly.userData.push("tags", "x");
            Countly.userData.push("tags", "y");
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([{ custom: {
                    score: { $inc: 6 },
                    factor: { $mul: 6 },
                    best: { $max: 9 },
                    lowest: { $min: 1 },
                    first: { $setOnce: "a" },
                    tags: { $push: ["x", "y"] }
                } }]);
            });
        });
    });

    it("saves the pending change of a key first when a different change for it comes", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.increment("score");
            Countly.userData.multiply("score", 2);
            Countly.userData.set("plan", "basic");
            Countly.userData.set("plan", "pro");
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([
                    { custom: { score: { $inc: 1 } } },
                    { custom: { score: { $mul: 2 }, plan: "pro" } }
                ]);
            });
        });
    });

    it("saves the pending value of a key first when a modifier for it comes, and the pending modifier first when a value comes", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.set("score", 5);
            Countly.userData.increment("score");
            Countly.userData.set("score", 7);
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([
                    { custom: { score: 5 } },
                    { custom: { score: { $inc: 1 } } },
                    { custom: { score: 7 } }
                ]);
            });
        });
    });

    it("saves a pending deletion of a key first when a modifier for it comes", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.unset("tags");
            Countly.userData.push("tags", "x");
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([
                    { custom: { tags: "" } },
                    { custom: { tags: { $push: ["x"] } } }
                ]);
            });
        });
    });

    it("ignores the profile calls made without the users consent, so nothing goes out once the consent is given", () => {
        hp.haltAndClearStorage(() => {
            var saveLines = [];
            Countly.init({
                app_key: hp.appKey,
                url: "https://example.count.ly",
                test_mode: true,
                require_consent: true,
                log_listener: (message) => {
                    if (message.indexOf("[userData] save") !== -1) {
                        saveLines.push(message);
                    }
                }
            });
            Countly.userData.set("plan", "pro");
            Countly.userData.unset("old");
            Countly.userData.increment("score");
            Countly.user_details({ name: "Jane" });
            afterQueue((details) => {
                expect(details, "nothing sent without the users consent").to.have.length(0);
                expect(saveLines, "nothing waits, so the heartbeat does not save").to.have.length(0);
                Countly.add_consent("users");
            });
            afterQueue((details) => {
                expect(details, "the calls made without the consent stay ignored").to.have.length(0);
            });
        });
    });

    it("drops the pending changes when the users consent is removed", () => {
        hp.haltAndClearStorage(() => {
            Countly.noHeartBeat = true;
            Countly.init({ app_key: hp.appKey, url: "https://example.count.ly", test_mode: true, require_consent: true, consents: ["users"] });
            Countly.userData.set("plan", "pro");
            Countly.user_details({ name: "Jane" });
            Countly.remove_consent("users");
            Countly.add_consent("users");
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.have.length(0);
            });
        });
    });
});

describe("Values that user profile changes ignore", () => {
    it("ignores a null value with a warning instead of sending it, so the stored value stays", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.userData.set("plan", null);
            Countly.userData.set_once("first_seen", null);
            Countly.userData.push("tags", null);
            Countly.user_details({ name: null, email: "jane@example.com", custom: { team: null, role: "admin" } });
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([{ email: "jane@example.com", custom: { role: "admin" } }]);
            });
        });
    });

    it("takes byear as a whole number, also given as text, and ignores other values with a warning", () => {
        hp.haltAndClearStorage(() => {
            initKeeping(false);
            Countly.user_details({ byear: "1990" });
            Countly.userData.save();
            Countly.user_details({ byear: "nineteen" });
            Countly.user_details({ byear: 1990.5 });
            Countly.userData.save();
            afterQueue((details) => {
                expect(details).to.deep.equal([{ byear: 1990 }]);
            });
        });
    });
});
