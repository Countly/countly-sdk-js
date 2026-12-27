/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

// the calls that start, end or replace the SDK instance the other calls run on
var notCalled = ["init", "halt", "CountlyClass"];
var namespaces = ["userData", "feedback", "content", "remoteConfig"];

function initWithLog(logs) {
    Countly.init({
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        manual_session_control: true,
        debug: true,
        log_listener: (message, level) => logs.push({ level: level, message: message }),
        fake_request_handler: () => ({ status: 200, responseText: JSON.stringify({ result: "Success" }) })
    });
}

// the public functions of the SDK, as "name" or "namespace.name"
function publicFunctions() {
    var names = [];
    Object.keys(Countly).forEach((name) => {
        if (typeof Countly[name] === "function" && name.charAt(0) !== "_" && notCalled.indexOf(name) === -1) {
            names.push(name);
        }
    });
    namespaces.forEach((space) => {
        Object.keys(Countly[space] || {}).forEach((name) => {
            if (typeof Countly[space][name] === "function") {
                names.push(space + "." + name);
            }
        });
    });
    return names;
}

// calls the public function with the arguments on a newly initialized SDK and gives back what it threw, or null
function errorOfCall(path, args) {
    Countly.halt();
    initWithLog([]);
    var parts = path.split(".");
    var owner = parts.length === 2 ? Countly[parts[0]] : Countly;
    try {
        var result = owner[parts[parts.length - 1]].apply(owner, args);
        if (result && typeof result.catch === "function") {
            result.catch(() => {});
        }
        return null;
    }
    catch (error) {
        return String(error);
    }
}

describe("Public calls without their required argument", () => {
    it("throw no error into the site's code, whichever public function is called without arguments, with null, with an empty object or with a text", () => {
        hp.haltAndClearStorage(() => {
            initWithLog([]);
            var names = publicFunctions();
            expect(names.length).to.be.above(100);
            var thrown = [];
            names.forEach((path) => {
                [[], [null], [{}], ["text"]].forEach((args) => {
                    var error = errorOfCall(path, args);
                    if (error) {
                        thrown.push(path + "(" + args.map((arg) => JSON.stringify(arg)).join() + "): " + error);
                    }
                });
            });
            expect(thrown).to.deep.equal([]);
        });
    });
    it("ignore the call with a warning and record nothing", () => {
        hp.haltAndClearStorage(() => {
            var logs = [];
            initWithLog(logs);
            var calls = {
                add_event: () => Countly.add_event(),
                user_details: () => Countly.user_details(null),
                report_trace: () => Countly.report_trace(),
                getFeedbackWidgetData: () => Countly.getFeedbackWidgetData(null, () => {}),
                recordRatingWidgetWithID: () => Countly.recordRatingWidgetWithID(),
                report_feedback: () => Countly.report_feedback(null),
                enableRatingWidgets: () => Countly.enableRatingWidgets(),
                track_clicks: () => Countly.track_clicks({}),
                track_scrolls: () => Countly.track_scrolls("text"),
                track_links: () => Countly.track_links({}),
                track_forms: () => Countly.track_forms({}),
                collect_from_forms: () => Countly.collect_from_forms({})
            };
            Object.keys(calls).forEach((name) => {
                calls[name]();
                var warned = logs.some((entry) => entry.level === "warning" && entry.message.indexOf("[Countly] " + name + ",") === 0);
                expect(warned, "a warning for " + name).to.equal(true);
            });
            cy.wait(1500).then(() => {
                var queues = hp.waitingQueues();
                expect(queues.eventQ.length).to.equal(0);
                expect(queues.requestQ.filter((request) => request.user_details || request.apm)).to.have.length(0);
            });
        });
    });
    it("leave out a callback that is not a function, with a warning, and still get the widget list", () => {
        hp.haltAndClearStorage(() => {
            var logs = [];
            var sent = [];
            Countly.init({
                app_key: hp.appKey,
                url: "https://your.domain.count.ly",
                manual_session_control: true,
                debug: true,
                log_listener: (message, level) => logs.push({ level: level, message: message }),
                fake_request_handler: (request) => {
                    sent.push(request.params);
                    return { status: 200, responseText: JSON.stringify({ result: [] }) };
                }
            });
            Countly.get_available_feedback_widgets("text");
            var warned = logs.some((entry) => entry.level === "warning" && entry.message.indexOf("[Countly] get_available_feedback_widgets,") === 0);
            expect(warned).to.equal(true);
            cy.wait(hp.sWait2).then(() => {
                expect(sent.filter((params) => params.method === "feedback")).to.have.length(1);
            });
        });
    });
});
