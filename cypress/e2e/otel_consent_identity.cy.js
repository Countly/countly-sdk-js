/* eslint-disable require-jsdoc */
// When Countly.otel records and sends: with the apm consent, for the visitor, device ID and app key of the moment, and
// never in offline mode.
var Countly = require("../../Countly.otel.js");
const { APP_KEY, requestsOf, startOtel, waitForRecords, waitForRequests } = require("../support/otel_helper");

const consentRequired = { require_consent: true };

/**
 * Checks that nothing but the given spans arrives: sends a last one, which arrives after what was sent before it
 * @param {Array<string>} names - the names of the spans that should have arrived
 * @returns {Cypress.Chainable<Array>} the spans
 */
function expectOnlySpans(names) {
    return cy.wrap(null, { log: false }).then(() => {
        Countly.otel.startSpan("last").end();
        return Countly.otel.flush();
    }).then(() => waitForRecords("traces", (spans) => spans.some((span) => span.name === "last"))).then((spans) => {
        expect(spans.map((span) => span.name)).to.deep.equal(names.concat("last"));
        return cy.wrap(spans, { log: false });
    });
}

describe("Countly.otel and the apm consent", () => {
    after(() => {
        cy.task("otlpStop");
    });

    it("Records nothing before the consent is given, and from then on everything", () => {
        startOtel({}, consentRequired, () => {
            expect(Countly.otel.isActive()).to.equal(false);
            const early = Countly.otel.startSpan("before consent");
            Countly.otel.recordMetric("before.consent", 1);
            Countly.otel.emitLog("before consent");
            cy.wrap(Countly.otel.flush()).then(() => {
                Countly.add_consent("events");
                expect(Countly.otel.isActive(), "with another consent").to.equal(false);
                Countly.add_consent("apm");
                expect(Countly.otel.isActive()).to.equal(true);
                early.end();
                Countly.otel.recordMetric("after.consent", 1);
                Countly.otel.emitLog("after consent");
                return Countly.otel.flush();
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(points.map((point) => point.name)).to.deep.equal(["after.consent"]);
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines.map((line) => line.body)).to.deep.equal(["after consent"]);
            });
            expectOnlySpans([]);
        });
    });

    it("Drops what waits and cancels the running spans when the consent is removed, also when it comes back", () => {
        startOtel({}, { require_consent: true, consents: ["apm"] }, () => {
            const running = Countly.otel.startSpan("running");
            Countly.otel.startSpan("waiting").end();
            Countly.otel.recordMetric("waiting.metric", 1, { type: "counter" });
            Countly.otel.emitLog("waiting line");
            Countly.remove_consent("apm");
            expect(Countly.otel.isActive()).to.equal(false);
            expect(Countly.otel.startSpan("without consent").traceparent()).to.equal("");
            Countly.add_consent("apm");
            running.end();
            Countly.otel.recordMetric("waiting.metric", 5, { type: "counter" });
            Countly.otel.emitLog("line after");
            expectOnlySpans([]);
            waitForRecords("metrics", 1).then((points) => {
                expect(points.map((point) => [point.name, point.value])).to.deep.equal([["waiting.metric", 5]]);
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines.map((line) => line.body)).to.deep.equal(["line after"]);
            });
        });
    });

    it("Also cancels the running spans of an earlier device ID when the consent is removed", () => {
        startOtel({}, { require_consent: true, consents: ["apm"] }, () => {
            const running = Countly.otel.startSpan("running");
            Countly.change_id("new-device", true);
            Countly.otel.startSpan("waiting").end();
            Countly.remove_consent("apm");
            Countly.add_consent("apm");
            running.end();
            expectOnlySpans([]);
        });
    });

    it("Does not send again what was on its way when the consent was removed", () => {
        startOtel({}, { require_consent: true, consents: ["apm"] }, () => {
            cy.task("otlpReply", [{ status: 503, delay: 500 }]).then(() => {
                Countly.otel.startSpan("on its way").end();
                Countly.otel.flush();
            });
            waitForRequests((requests) => requestsOf(requests, "traces").length === 1).then(() => {
                Countly.remove_consent("apm");
                Countly.add_consent("apm");
            });
            expectOnlySpans([]);
        });
    });

    it("Keeps telemetry going when another consent is removed", () => {
        startOtel({}, { require_consent: true, consents: ["apm", "events"] }, () => {
            Countly.otel.startSpan("kept").end();
            Countly.remove_consent("events");
            expectOnlySpans(["kept"]);
        });
    });

    it("Starts the automatic recording only once the consent is given", () => {
        startOtel({ autoInstrument: { deviceMetrics: false, webVitals: false, documentLoad: false } }, consentRequired, () => {
            const before = window.fetch;
            Countly.add_consent("apm");
            expect(window.fetch, "fetch once the consent is given").not.to.equal(before);
            Countly.halt();
            expect(window.fetch, "fetch after halt").to.equal(before);
        });
    });

    it("Records nothing for an ignored visitor", () => {
        startOtel({}, null, () => {
            Countly.otel.startSpan("before").end();
            Countly.i[APP_KEY].opt_out();
            expect(Countly.otel.isActive()).to.equal(false);
            Countly.otel.startSpan("ignored").end();
            cy.wrap(Countly.otel.flush()).then(() => Countly.i[APP_KEY].opt_in());
            expectOnlySpans([]);
        });
    });

    it("Records nothing while the server's behavior settings turn tracking off", () => {
        startOtel({}, { behavior_settings: { c: { tracking: false } } }, () => {
            expect(Countly.otel.isActive()).to.equal(false);
            Countly.otel.startSpan("a").end();
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length).to.equal(0);
            });
        });
    });

    it("Follows the server's behavior settings also where the SDK stores nothing", () => {
        startOtel({}, { storage: "none", behavior_settings: { c: { tracking: false } } }, () => {
            expect(Countly.otel.isActive()).to.equal(false);
            Countly.otel.startSpan("a").end();
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length).to.equal(0);
            });
        });
    });

    it("Begins the automatic recording when the server turns tracking on again", () => {
        startOtel({ autoInstrument: { documentLoad: false, webVitals: false, deviceMetrics: false } }, { behavior_settings: { c: { tracking: false } } }, (server) => {
            const request = (path) => fetch(server + path).then((response) => response.text());
            cy.wrap(null).then(() => request("/off")).then(() => {
                Countly._internals.onStorageChange("cly_config", JSON.stringify({ c: { tracking: true } }));
                expect(Countly.otel.isActive()).to.equal(true);
                return request("/on");
            }).then(() => Countly.otel.flush());
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["GET /on"]);
            });
        });
    });

    it("Sends nothing while the server's behavior settings turn networking off", () => {
        startOtel({}, { behavior_settings: { c: { networking: false } } }, () => {
            expect(Countly.otel.isActive()).to.equal(true);
            Countly.otel.startSpan("a").end();
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length).to.equal(0);
            });
        });
    });
});

describe("Countly.otel and the device ID", () => {
    /**
     * The device IDs spans, metrics and log lines arrived with
     * @param {Array} records - the records
     * @param {Function} nameOf - gives the name of a record
     * @returns {Array} name and device ID of each
     */
    const owners = (records, nameOf) => records.map((record) => [nameOf(record), record.resource["device.id"]]);

    [true, false].forEach((merge) => {
        it("Sends what was recorded before a device ID change " + (merge ? "with" : "without") + " merge under the ID of that time, and the rest under the new one", () => {
            startOtel({}, null, () => {
                const across = Countly.otel.startSpan("started before");
                Countly.otel.startSpan("before").end();
                Countly.otel.recordMetric("steps", 1, { type: "counter" });
                Countly.otel.emitLog("before");
                Countly.change_id("new-device", merge);
                across.end();
                Countly.otel.startSpan("after").end();
                Countly.otel.recordMetric("steps", 10, { type: "counter" });
                Countly.otel.emitLog("after");
                Countly.otel.flush();
                waitForRecords("traces", 3).then((spans) => {
                    expect(owners(spans, (span) => span.name)).to.deep.equal([["before", "otel-device"], ["started before", "otel-device"], ["after", "new-device"]]);
                });
                waitForRecords("metrics", 2).then((points) => {
                    expect(owners(points, (point) => point.value)).to.deep.equal([[1, "otel-device"], [10, "new-device"]]);
                });
                waitForRecords("logs", 2).then((lines) => {
                    expect(owners(lines, (line) => line.body)).to.deep.equal([["before", "otel-device"], ["after", "new-device"]]);
                });
            });
        });
    });

    it("Still sends what the user before the change consented to when a change without merge removes the consents", () => {
        startOtel({}, { require_consent: true, consents: ["apm"] }, () => {
            const running = Countly.otel.startSpan("running");
            Countly.otel.startSpan("of the first user").end();
            Countly.otel.recordMetric("of.the.first.user", 1);
            Countly.change_id("new-device", false);
            expect(Countly.otel.isActive(), "for the new user").to.equal(false);
            running.end();
            Countly.otel.startSpan("not consented").end();
            waitForRecords("metrics", 1).then((points) => {
                expect(owners(points, (point) => point.name)).to.deep.equal([["of.the.first.user", "otel-device"]]);
            });
            cy.wrap(null).then(() => Countly.add_consent("apm"));
            expectOnlySpans(["of the first user"]).then((spans) => {
                expect(owners(spans, (span) => span.name)).to.deep.equal([["of the first user", "otel-device"], ["last", "new-device"]]);
            });
        });
    });

    it("Sends nothing in offline mode, and then everything under the device ID given at its end", () => {
        startOtel({}, { device_id: undefined, offline_mode: true }, () => {
            Countly.otel.startSpan("offline").end();
            Countly.otel.recordMetric("offline.metric", 1);
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requests.filter((request) => request.path.indexOf("/v2/v1/") === 0).length, "telemetry requests in offline mode").to.equal(0);
                Countly.disable_offline_mode("real-device");
                return Countly.otel.flush();
            });
            waitForRecords("traces", 1).then((spans) => {
                expect(owners(spans, (span) => span.name)).to.deep.equal([["offline", "real-device"]]);
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(owners(points, (point) => point.name)).to.deep.equal([["offline.metric", "real-device"]]);
            });
            cy.task("otlpRequests").then((requests) => {
                expect(requests.filter((request) => request.path.indexOf("/v2/v1/") === 0 && request.body.indexOf("temp_id") !== -1).length, "requests with the placeholder ID").to.equal(0);
            });
        });
    });

    it("Keeps what was recorded offline with the ID that ended offline mode, when the ID changes right after", () => {
        startOtel({}, { device_id: undefined, offline_mode: true }, () => {
            Countly.otel.startSpan("offline").end();
            Countly.otel.recordMetric("offline.metric", 1);
            Countly.disable_offline_mode("first-user");
            Countly.change_id("second-user", false);
            Countly.otel.startSpan("after").end();
            Countly.otel.flush();
            waitForRecords("traces", 2).then((spans) => {
                expect(owners(spans, (span) => span.name)).to.deep.equal([["offline", "first-user"], ["after", "second-user"]]);
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(owners(points, (point) => point.name)).to.deep.equal([["offline.metric", "first-user"]]);
            });
        });
    });

    it("Holds what is recorded while the SDK has no device ID, and gives it the next one", () => {
        startOtel({}, {}, () => {
            const instance = Countly.i[APP_KEY];
            instance.device_id = null;
            Countly.otel.startSpan("without an ID").end();
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length, "requests without an ID").to.equal(0);
                instance.device_id = "next-device";
                return Countly.otel.flush();
            });
            waitForRecords("traces", 1).then((spans) => {
                expect(owners(spans, (span) => span.name)).to.deep.equal([["without an ID", "next-device"]]);
            });
        });
    });

    it("Follows a change of the app key and of the server URL", () => {
        startOtel({}, null, () => {
            Countly.otel.startSpan("first app").end();
            Countly.change_app_key("OTEL_OTHER_APP");
            Countly.otel.startSpan("second app").end();
            Countly.otel.flush();
            waitForRequests((requests) => requestsOf(requests, "traces").length === 2).then((requests) => {
                expect(requestsOf(requests, "traces").map((request) => [request.headers["x-countly-app-key"], JSON.parse(request.body).resourceSpans[0].scopeSpans[0].spans.map((span) => span.name)])).to.deep.equal([[APP_KEY, ["first app"]], ["OTEL_OTHER_APP", ["second app"]]]);
            });
            cy.intercept("POST", "https://moved.example.com/v2/v1/traces", { statusCode: 200, body: "{}" }).as("moved").then(() => {
                Countly.change_server_url("https://moved.example.com");
                Countly.otel.startSpan("moved").end();
                Countly.otel.flush();
            });
            cy.wait("@moved").its("request.headers").should("have.property", "x-countly-app-key", "OTEL_OTHER_APP");
        });
    });
});
