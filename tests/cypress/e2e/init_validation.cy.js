/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initAndRecord(appKey, lines) {
    Countly.init({
        manual_session_control: true,
        app_key: appKey,
        url: "https://your.domain.count.ly",
        test_mode: true,
        log_listener: (message, level) => lines.push(level + " " + message)
    });
    Countly.begin_session();
    Countly.add_event({ key: "after_init", count: 1 });
}

describe("Init validation", () => {
    it("Does not start with the placeholder app key YOUR_APP_KEY, and records nothing after it", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initAndRecord("YOUR_APP_KEY", lines);
            cy.wait(500).then(() => {
                var queues = Countly._internals.getLocalQueues();
                expect(queues.requestQ.length, "no request").to.equal(0);
                expect(queues.eventQ.length, "no event").to.equal(0);
                expect(lines.some((line) => line.indexOf("error [Countly] initialize, The app key must be") === 0), "an error log").to.equal(true);
            });
        });
    });

    it("Does not start without an app key", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initAndRecord("", lines);
            cy.wait(500).then(() => {
                var queues = Countly._internals.getLocalQueues();
                expect(queues.requestQ.length, "no request").to.equal(0);
                expect(queues.eventQ.length, "no event").to.equal(0);
            });
        });
    });

    it("Removes every trailing slash of the server URL, with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://your.domain.count.ly///",
                test_mode: true,
                log_listener: (message, level) => lines.push(level + " " + message)
            });
            expect(Countly.i[hp.appKey].url).to.equal("https://your.domain.count.ly");
            expect(lines.some((line) => line.indexOf("warning [Countly] initialize, Removed the trailing") === 0), "a warning log").to.equal(true);
        });
    });
});
