/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

// inits the SDK without a device ID, keeping every request in the queue unless the extra options say otherwise
function init(extra) {
    Countly.init(Object.assign({
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true,
        debug: true
    }, extra || {}));
}

// the waiting requests, also those a tab in offline mode leaves in the shared storage
function queuedWith(test) {
    return hp.waitingQueues().requestQ.filter(test);
}

function withEvent(key) {
    return (request) => typeof request.events === "string" && request.events.indexOf("\"" + key + "\"") !== -1;
}

describe("Offline mode that starts after init", () => {
    it("stays on for the next page, and disable_offline_mode then returns to the earlier device ID and its type", () => {
        hp.haltAndClearStorage(() => {
            init({ manual_session_control: true });
            var firstId = Countly.get_device_id();
            Countly.enable_offline_mode();
            Countly.add_event({ key: "while_offline", count: 1 });
            Countly._internals.sendEventsForced();
            // a new request waits up to a second for the user agent client hints before it is queued
            cy.wait(1500).then(() => {
                expect(queuedWith(withEvent("while_offline")).map((r) => r.device_id), "recorded under the placeholder").to.deep.equal(["[CLY]_temp_id"]);
                expect(localStorage.getItem(hp.appKey + "/cly_id"), "the stored device ID").to.equal("[CLY]_temp_id");
                Countly.halt();
                init({ manual_session_control: true });
                expect(Countly.get_device_id(), "the device ID on the next page").to.equal("[CLY]_temp_id");
                expect(Countly.get_device_id_type(), "its type on the next page").to.equal(Countly.DeviceIdType.TEMPORARY_ID);
                Countly.disable_offline_mode();
                expect(Countly.get_device_id(), "the device ID after offline mode").to.equal(firstId);
                expect(Countly.get_device_id_type(), "its type after offline mode").to.equal(Countly.DeviceIdType.SDK_GENERATED);
                var held = queuedWith(withEvent("while_offline"));
                expect(held.map((r) => r.device_id + " " + r.t), "what was recorded in offline mode").to.deep.equal([firstId + " 1"]);
                expect(localStorage.getItem(hp.appKey + "/cly_id_before_offline"), "the earlier device ID is no longer kept").to.equal(null);
            });
        });
    });

    it("ends the session and the view of the user who leaves, as a device ID change without merge does", () => {
        hp.haltAndClearStorage(() => {
            init();
            Countly.track_sessions();
            Countly.track_view("page of the first user");
            cy.wait(hp.sWait2).then(() => {
                var firstId = Countly.get_device_id();
                Countly.enable_offline_mode();
                var ended = queuedWith((r) => r.end_session);
                expect(ended.map((r) => r.device_id), "end_session requests").to.deep.equal([firstId]);
                var view = queuedWith((r) => withEvent("[CLY]_view")(r) && r.events.indexOf("\"dur\"") !== -1);
                expect(view.map((r) => r.device_id), "the view with its duration").to.deep.equal([firstId]);
            });
        });
    });

    it("omits the calls that need the server's answer, gives their callback an error and sends nothing under the placeholder", () => {
        hp.haltAndClearStorage(() => {
            var direct = [];
            var remoteConfigError = null;
            init({
                manual_session_control: true,
                test_mode: false,
                remote_config: true,
                offline_mode: true,
                fake_request_handler: (req) => {
                    if (req.functionName !== "send_request_queue") {
                        direct.push(req.functionName + " for " + req.params.device_id);
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.fetch_remote_config((error) => {
                remoteConfigError = error;
            });
            Countly.enrollUserToAb(["key"]);
            Countly.content.enterContentZone();
            Countly.present_feedback_widget({ _id: "nps-widget", type: "nps" });
            cy.wait(hp.mWait + 1000).then(() => {
                expect(remoteConfigError, "the remote config callback").to.be.an("error");
                expect(direct, "requests outside the queue").to.deep.equal([]);
                expect(document.getElementById("countly-surveys-iframe"), "the widget").to.equal(null);
            });
        });
    });
});
