/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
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

describe("Offline mode that ends with requests kept in memory", () => {
    /**
     * Inits the SDK in offline mode with an automatic session and keeps the parameters of what it sends
     * @param {Object=} extra - more init options
     * @returns {Array<Object>} the parameters of every request, filled as they are sent
     */
    function initOffline(extra) {
        var sent = [];
        init(Object.assign({
            manual_session_control: false,
            test_mode: false,
            offline_mode: true,
            interval: 200,
            fake_request_handler: (req) => {
                sent.push(JSON.parse(JSON.stringify(req.params)));
                return { status: 200, responseText: req.params.method === "sc" ? "{\"v\":1,\"t\":1,\"c\":{}}" : "{\"result\":\"Success\"}" };
            }
        }, extra || {}));
        return sent;
    }

    it("sends the session under the new device ID when offline mode ends right after init", () => {
        hp.haltAndClearStorage(() => {
            var sent = initOffline();
            Countly.disable_offline_mode("person");
            cy.wait(2000).then(() => {
                expect(sent.filter((params) => params.begin_session).map((params) => params.device_id + " " + params.t)).to.deep.equal(["person 0"]);
                expect(sent.filter((params) => params.device_id !== "person"), "requests under another device ID").to.deep.equal([]);
            });
        });
    });

    it("sends what waited for the consent under the new device ID, and one health check", () => {
        hp.haltAndClearStorage(() => {
            var sent = initOffline({ require_consent: true, enable_temp_consent_mode: true });
            Countly.add_event({ key: "while_offline" });
            cy.wait(1000).then(() => {
                Countly.disable_offline_mode("person");
                expect(sent, "sent before the decision").to.deep.equal([]);
                Countly.add_all_consents();
            });
            cy.wait(2000).then(() => {
                expect(sent.filter((params) => params.begin_session)).to.have.length(1);
                expect(sent.filter((params) => params.device_id !== "person"), "requests under another device ID").to.deep.equal([]);
                expect(sent.filter((params) => params.hc), "health checks").to.have.length(1);
            });
        });
    });
});
