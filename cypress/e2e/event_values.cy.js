/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

var lines = [];

// inits the SDK with every event kept in the event queue, and collects its warnings about recorded values
function init(extra) {
    lines = [];
    Countly.init(Object.assign({
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true,
        test_mode_eq: true,
        log_listener: (message, level) => {
            if (level === "warning" && message.indexOf("add_cly_event") !== -1) {
                lines.push(message);
            }
        }
    }, extra || {}));
}

// the recorded events, without the page orientation the SDK records at init
function queuedEvents() {
    return hp.waitingQueues().eventQ.filter((e) => e.key !== "[CLY]_orientation");
}


describe("The values segmentation accepts", () => {
    it("keeps strings, numbers, booleans and lists of those, and what JSON turns into them", () => {
        hp.haltAndClearStorage(() => {
            init();
            var date = new Date(0);
            Countly.add_event({ key: "all", segmentation: { text: "a", number: 1.5, yes: true, list: ["a", 2, false], empty: [], date: date, big: BigInt("12345678901234567890") } });
            expect(queuedEvents()[0].segmentation).to.deep.equal({ text: "a", number: 1.5, yes: true, list: ["a", 2, false], empty: [], date: date.toISOString(), big: "12345678901234567890" });
            expect(lines).to.deep.equal([]);
        });
    });

    it("sends an object as it is, with a warning, as the server keeps it although the dashboard can not show it", () => {
        hp.haltAndClearStorage(() => {
            init();
            var given = { cart: [{ sku: "a", price: 2 }], user: { plan: "pro", tags: ["x"] }, matrix: [["a"], ["b"]] };
            Countly.add_event({ key: "nested", segmentation: given });
            expect(queuedEvents()[0].segmentation).to.deep.equal(given);
            Object.keys(given).forEach((key) => {
                expect(lines.filter((line) => line.indexOf("The value of [" + key + "] is or has an object") !== -1).length, "warnings for " + key).to.equal(1);
            });
        });
    });

    it("leaves out only the items of a list that say nothing", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.add_event({ key: "lists", segmentation: { tags: ["a", null, "b"], numbers: [1, NaN, 3], calls: [() => 1] } });
            expect(queuedEvents()[0].segmentation).to.deep.equal({ tags: ["a", "b"], numbers: [1, 3], calls: [] });
            expect(lines.length).to.equal(3);
        });
    });

    it("leaves out every other value with a warning that names its key", () => {
        hp.haltAndClearStorage(() => {
            init();
            var circular = {};
            circular.self = circular;
            var refused = { none: null, notANumber: NaN, infinite: Infinity, action: () => 1, circular: circular };
            Countly.add_event({ key: "some", segmentation: Object.assign({ kept: "yes", missing: undefined }, refused) });
            expect(JSON.parse(JSON.stringify(queuedEvents()[0].segmentation))).to.deep.equal({ kept: "yes" });
            Object.keys(refused).forEach((key) => {
                expect(lines.filter((line) => line.indexOf("[" + key + "]") !== -1).length, "warnings for " + key).to.equal(1);
            });
            expect(lines.length, "a value that is not given gets no warning").to.equal(Object.keys(refused).length);
        });
    });

    it("applies the same rule to the segmentation of views and errors", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.track_pageview("page", null, { color: "red", none: null });
            Countly.log_error(new Error("test"), { color: "red", none: null });
            expect(queuedEvents()[0].segmentation).to.include({ name: "page", color: "red" });
            expect(queuedEvents()[0].segmentation).to.not.have.property("none");
            cy.fetch_local_request_queue().then((rq) => {
                expect(JSON.parse(rq.filter((r) => r.crash)[0].crash)._custom).to.deep.equal({ color: "red" });
            });
        });
    });

    it("leaves out user properties without a value, which the server would delete, and keeps the others as they are", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.user_details({ name: null, byear: NaN, email: "", custom: { gone: null, address: { city: "Seoul" }, color: "red" } });
            Countly.userData.set("broken", NaN);
            Countly.userData.set("nothing", null);
            Countly.userData.increment_by("score", Infinity);
            Countly.userData.unset("deleted");
            Countly.userData.save();
            cy.fetch_local_request_queue().then((rq) => {
                expect(JSON.parse(rq.filter((r) => r.user_details)[0].user_details)).to.deep.equal({ email: "", custom: { address: { city: "Seoul" }, color: "red", deleted: "" } });
            });
        });
    });
});

describe("What the internal limits cut", () => {
    var limits = { max_key_length: 8, max_value_size: 8, max_segmentation_values: 3 };

    it("leaves numbers as they are", () => {
        hp.haltAndClearStorage(() => {
            init(limits);
            Countly.add_event({ key: "numbers", segmentation: { price: 1234567890.25, text: "1234567890" } });
            expect(queuedEvents()[0].segmentation).to.deep.equal({ price: 1234567890.25, text: "12345678" });
            Countly.userData.increment_by("score", 1234567890);
            Countly.userData.save();
            cy.fetch_local_request_queue().then((rq) => {
                expect(JSON.parse(rq.filter((r) => r.user_details)[0].user_details).custom).to.deep.equal({ score: { $inc: 1234567890 } });
            });
        });
    });

    it("leaves the address of the page as it is, and counts only the segmentation the site gives", () => {
        hp.haltAndClearStorage(() => {
            var address = "/a/page/with/a/long/address";
            init(Object.assign({ getViewUrl: () => address }, limits));
            Countly.track_pageview("the name of the page", null, { one: 1, two: 2, three: "a long value", four: 4 });
            var segmentation = queuedEvents()[0].segmentation;
            expect(segmentation).to.include({ name: "the name", view: address, one: 1, two: 2, three: "a long v" });
            expect(segmentation).to.not.have.property("four");
            expect(segmentation.domain).to.equal(window.location.hostname);
        });
    });

    it("cuts the feedback values the site gives, but not the ID of the widget", () => {
        hp.haltAndClearStorage(() => {
            init(limits);
            Countly.recordRatingWidgetWithID({ widget_id: "614871419f030e44be07d82f", rating: 3, comment: "a long comment", email: "someone@example.com" });
            Countly.reportFeedbackWidgetManually({ _id: "614871419f030e44be07d82f", type: "nps", name: "nps" }, {}, { rating: 3, comment: "a long comment" });
            queuedEvents().forEach((event) => {
                expect(event.segmentation).to.include({ widget_id: "614871419f030e44be07d82f", rating: 3, comment: "a long c" });
            });
            expect(queuedEvents()[0].segmentation.email).to.equal("someone@");
            expect(queuedEvents().length).to.equal(2);
        });
    });

    it("cuts the values of an internal event that the site records itself", () => {
        hp.haltAndClearStorage(() => {
            init(limits);
            Countly.add_event({ key: "[CLY]_view", segmentation: { name: "the name of the page" } });
            expect(queuedEvents()[0]).to.deep.include({ key: "[CLY]_view", segmentation: { name: "the name" } });
        });
    });
});

describe("The events that observe AI models", () => {
    var keys = ["[CLY]_llm_interaction", "[CLY]_llm_tool_used", "[CLY]_llm_tool_usage_parameter", "[CLY]_llm_interaction_feedback"];

    it("are internal events, so a list of allowed events from the server does not drop them", () => {
        hp.haltAndClearStorage(() => {
            init({ behavior_settings: { c: { ew: ["purchase"] } } });
            keys.concat("purchase", "other").forEach((key) => Countly.add_event({ key: key, segmentation: { model: "m" } }));
            expect(queuedEvents().map((e) => e.key)).to.deep.equal(keys.concat("purchase"));
        });
    });

    it("are recorded also when the server turned custom events off", () => {
        hp.haltAndClearStorage(() => {
            init({ behavior_settings: { c: { cet: false } } });
            keys.concat("purchase").forEach((key) => Countly.add_event({ key: key }));
            expect(queuedEvents().map((e) => e.key)).to.deep.equal(keys);
        });
    });
});

describe("An event key that starts with [CLY]_ and is not an internal event", () => {
    it("is a custom event: the event filters and the previous event ID apply to it", () => {
        hp.haltAndClearStorage(() => {
            init({ behavior_settings: { c: { eb: ["[CLY]_blocked"] } } });
            Countly.add_event({ key: "first" });
            Countly.add_event({ key: "[CLY]_blocked" });
            Countly.add_event({ key: "[CLY]_own" });
            Countly.add_event({ key: "[CLY]_content_shown" });
            Countly.add_event({ key: "last" });
            var events = queuedEvents();
            expect(events.map((e) => e.key)).to.deep.equal(["first", "[CLY]_own", "[CLY]_content_shown", "last"]);
            expect(events[1].peid, "the event before the own one").to.equal(events[0].id);
            expect(events[2], "an event of the content zone").to.not.have.property("peid");
            expect(events[3].peid, "the event before the last one").to.equal(events[1].id);
        });
    });
});
