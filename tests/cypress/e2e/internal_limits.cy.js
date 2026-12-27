/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

const limits = {
    key: 8,
    value: 8,
    segment: 3,
    breadcrumb: 2,
    line_thread: 3,
    line_length: 10
};

function initMain() {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode_eq: true,
        test_mode: true,
        debug: true,
        max_key_length: limits.key, // set maximum key length here
        max_value_size: limits.value, // set maximum value length here
        max_segmentation_values: limits.segment, // set maximum segmentation number here
        max_breadcrumb_count: limits.breadcrumb, // set maximum number of logs that will be stored before erasing old ones
        max_stack_trace_lines_per_thread: limits.line_thread, // set maximum number of lines for stack trace
        max_stack_trace_line_length: limits.line_length // set maximum length of a line for stack 
    });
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

/**
 * The custom property requests that the customProperties changes make, merged into one request: a different modifier
 * for a key with a pending one saves the pending changes first, so "byear" and "gender" go out in six requests
 * @param {Array} rq - the request queue
 * @returns {Object} the first request, with the custom properties of all of them
 */
function mergedCustomRequest(rq) {
    expect(rq.length, "one request per different change of a key, in call order").to.equal(6);
    var custom = {};
    rq.forEach((req) => {
        var part = JSON.parse(req.user_details).custom;
        Object.keys(part).forEach((key) => {
            custom[key] = part[key] && typeof part[key] === "object" ? Object.assign(custom[key] || {}, part[key]) : part[key];
        });
    });
    return Object.assign({}, rq[0], { user_details: JSON.stringify({ custom: custom }) });
}

describe("Internal limit tests ", () => {
    it("Checks if custom event limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.add_event(customEvent);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_custom_event_limit(eq[0], customEvent, limits);
            });
        });
    });
    it("Checks if view event limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.track_pageview(viewName);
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
            Countly.add_log(bread.one);
            Countly.add_log(bread.two);
            Countly.add_log(bread.three);
            Countly.add_log(bread.four);
            Countly.add_log(bread.five);
            Countly.add_log(bread.six);
            Countly.add_log(bread.seven);
            Countly.log_error(error);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_error_limit(rq[0], limits);
            });
        });
    });
    it("Checks if user detail limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.user_details(userDetail);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], userDetail, limits);
            });
        });
    });
    it("Checks if custom property limits works", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.userData.set(customProperties.set[0], customProperties.set[1]); // set custom property
            Countly.userData.set_once(customProperties.set_once[0], customProperties.set_once[1]); // set custom property only if property does not exist
            Countly.userData.increment_by(customProperties.increment_by[0], customProperties.increment_by[1]); // increment value in key by provided value
            Countly.userData.multiply(customProperties.multiply[0], customProperties.multiply[1]); // multiply value in key by provided value
            Countly.userData.max(customProperties.max[0], customProperties.max[1]); // save max value between current and provided
            Countly.userData.min(customProperties.min[0], customProperties.min[1]); // save min value between current and provided
            Countly.userData.push(customProperties.push[0], customProperties.push[1]); // add value to key as array element
            Countly.userData.push_unique(customProperties.push_unique[0], customProperties.push_unique[1]); // add value to key as array element, but only store unique values in array
            Countly.userData.pull(customProperties.pull[0], customProperties.pull[1]); // remove value from array under property with key as name
            Countly.userData.save();
            cy.fetch_local_request_queue().then((rq) => {
                cy.check_custom_properties_limit(mergedCustomRequest(rq), customProperties, limits);
            });
        });
    });
    it("Applies the key and segmentation limits to the name and the metrics of a performance trace", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.report_trace({
                type: "device",
                name: "a very long trace name",
                stz: 1000,
                etz: 2000,
                apm_metrics: { "first long metric": 1, "second long metric": 2, "third long metric": 3, "fourth long metric": 4 }
            });
            cy.fetch_local_request_queue().then((rq) => {
                var traces = rq.filter((req) => req.apm).map((req) => JSON.parse(req.apm));
                expect(traces.length, "trace requests").to.equal(1);
                expect(traces[0].name, "the trace name, cut to the key limit").to.equal("a very l");
                expect(traces[0].apm_metrics, "the metrics, cut to the segmentation and key limits").to.deep.equal({ "first lo": 1, "second l": 2, "third lo": 3 });
            });
        });
    });
    it("Applies the stack trace line limit and line length limit also to an error text shorter than both together", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.log_error("1\n2\n3\n4\n5");
            Countly.log_error("abcdefghijklmnopqrstu");
            cy.fetch_local_request_queue().then((rq) => {
                var errors = rq.filter((req) => req.crash).map((req) => JSON.parse(req.crash)._error);
                expect(errors, "the error texts, cut to 3 lines and to 10 characters a line").to.deep.equal(["1\n2\n3", "abcdefghij"]);
            });
        });
    });
});

// taken before any test runs: the SDK truncates the event and user details objects it is given, in place
const customEventJson = JSON.stringify(customEvent);
const userDetailJson = JSON.stringify(userDetail);

/**
 * Starts the SDK with the same limits, set by the SDK behavior settings of the server instead of init options
 */
function initWithServerLimits() {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode_eq: true,
        test_mode: true,
        debug: true,
        behavior_settings: { c: { lkl: limits.key, lvs: limits.value, lsv: limits.segment, lbc: limits.breadcrumb, ltlpt: limits.line_thread, ltl: limits.line_length } }
    });
}

describe("Internal limit tests with the limits from the SDK behavior settings", () => {
    it("Applies the key, value and segmentation limits to custom events", () => {
        hp.haltAndClearStorage(() => {
            initWithServerLimits();
            var event = JSON.parse(customEventJson);
            Countly.add_event(event);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_custom_event_limit(eq[0], event, limits);
            });
        });
    });
    it("Applies the key limit to view names", () => {
        hp.haltAndClearStorage(() => {
            initWithServerLimits();
            Countly.track_pageview(viewName);
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(1);
                cy.check_view_event_limit(eq[0], viewName, limits);
            });
        });
    });
    it("Applies the breadcrumb and stack trace limits to crashes", () => {
        hp.haltAndClearStorage(() => {
            initWithServerLimits();
            Object.keys(bread).forEach((name) => Countly.add_log(bread[name]));
            Countly.log_error(error);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_error_limit(rq[0], limits);
            });
        });
    });
    it("Applies the key and value limits to user details", () => {
        hp.haltAndClearStorage(() => {
            initWithServerLimits();
            var details = JSON.parse(userDetailJson);
            Countly.user_details(details);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(1);
                cy.check_user_details(rq[0], details, limits);
            });
        });
    });
    it("Applies the key and value limits to custom user properties", () => {
        hp.haltAndClearStorage(() => {
            initWithServerLimits();
            Countly.userData.set(customProperties.set[0], customProperties.set[1]);
            Countly.userData.set_once(customProperties.set_once[0], customProperties.set_once[1]);
            Countly.userData.increment_by(customProperties.increment_by[0], customProperties.increment_by[1]);
            Countly.userData.multiply(customProperties.multiply[0], customProperties.multiply[1]);
            Countly.userData.max(customProperties.max[0], customProperties.max[1]);
            Countly.userData.min(customProperties.min[0], customProperties.min[1]);
            Countly.userData.push(customProperties.push[0], customProperties.push[1]);
            Countly.userData.push_unique(customProperties.push_unique[0], customProperties.push_unique[1]);
            Countly.userData.pull(customProperties.pull[0], customProperties.pull[1]);
            Countly.userData.save();
            cy.fetch_local_request_queue().then((rq) => {
                cy.check_custom_properties_limit(mergedCustomRequest(rq), customProperties, limits);
            });
        });
    });
});

describe("Developer limits below 1", () => {
    it("Ignores a limit below 1 with a warning and keeps the default", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode_eq: true,
                test_mode: true,
                max_key_length: 0,
                max_value_size: -5,
                max_segmentation_values: 0,
                log_listener: (message, level) => lines.push(level + " " + message)
            });
            Countly.add_event({ key: "a_key_of_some_length", segmentation: { color: "a value of some length" } });
            ["max_key_length", "max_value_size", "max_segmentation_values"].forEach((option) => {
                expect(lines.some((line) => line.indexOf("warning [Countly] initialize, " + option + " must be") === 0), option).to.equal(true);
            });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq[0].key).to.equal("a_key_of_some_length");
                expect(eq[0].segmentation.color).to.equal("a value of some length");
            });
        });
    });
});