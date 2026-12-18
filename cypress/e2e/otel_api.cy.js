/* eslint-disable require-jsdoc */
// Countly.otel: the otel init option, and the spans, metrics and log records of the app as they arrive at the server.
var Countly = require("../../Countly.otel.js");
var hp = require("../support/helper");
const { APP_KEY, recordsOf, requestsOf, startOtel, waitForRecords, waitForRequests, watchLog } = require("../support/otel_helper");
const { SDK_VERSION } = require("../../modules/Constants.js");

const nanos = (milliseconds) => String(milliseconds) + "000000";

describe("Countly.otel, the otel init option", () => {
    after(() => {
        cy.task("otlpStop");
    });

    it("Sends to the Countly server with the app key in a header only, and says where the records come from", () => {
        startOtel({}, { app_version: "3.2.1" }, () => {
            Countly.otel.startSpan("checkout").end();
            Countly.otel.recordMetric("cart.size", 3);
            Countly.otel.emitLog("paid");
            Countly.otel.flush();
            waitForRequests((requests) => ["traces", "metrics", "logs"].every((signal) => requestsOf(requests, signal).length === 1)).then((requests) => {
                ["traces", "metrics", "logs"].forEach((signal) => {
                    const sent = requestsOf(requests, signal);
                    expect(sent.length, signal + " requests").to.equal(1);
                    expect(sent[0].url, "no key in the URL").to.equal("/v2/v1/" + signal);
                    expect(sent[0].headers["x-countly-app-key"]).to.equal(APP_KEY);
                    expect(sent[0].headers["content-type"]).to.equal("application/json");
                    expect(sent[0].headers.cookie, "credentials").to.equal(undefined);
                    expect(sent[0].body.indexOf(APP_KEY), "the app key in the telemetry").to.equal(-1);
                });
            });
            waitForRecords("traces", 1).then((spans) => {
                expect(spans[0].resource).to.deep.equal({
                    "service.name": location.hostname,
                    "service.version": "3.2.1",
                    "telemetry.sdk.name": "countly-otel-web",
                    "telemetry.sdk.version": SDK_VERSION,
                    "telemetry.sdk.language": "webjs",
                    "device.id": "otel-device"
                });
                expect(spans[0].scope).to.deep.equal({ name: "countly-otel-web", version: SDK_VERSION });
            });
        });
    });

    it("Takes resource attributes of the app, but keeps the SDK's own", () => {
        startOtel({ resourceAttributes: { "service.name": "web-shop", "deployment.environment.name": "staging", "device.id": "other", "telemetry.sdk.name": "other" } }, null, () => {
            Countly.otel.startSpan("a").end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans[0].resource["service.name"]).to.equal("web-shop");
                expect(spans[0].resource["deployment.environment.name"]).to.equal("staging");
                expect(spans[0].resource["device.id"]).to.equal("otel-device");
                expect(spans[0].resource["telemetry.sdk.name"]).to.equal("countly-otel-web");
            });
        });
    });

    it("Sends to another endpoint without the app key, with the headers given for it", () => {
        startOtel(undefined, null, (server) => {
            cy.intercept("POST", "https://collector.example.com/otlp/v1/traces", { statusCode: 200, body: "{}" }).as("collector");
            hp.haltAndClearStorage(() => {
                Countly.init({ app_key: APP_KEY, url: server, test_mode: true, otel: { endpoint: "https://collector.example.com/otlp/", headers: { Authorization: "Bearer abc", "bad name": "x" } } });
                Countly.otel.startSpan("a").end();
                Countly.otel.flush();
                cy.wait("@collector").then((sent) => {
                    expect(sent.request.headers.authorization).to.equal("Bearer abc");
                    expect(sent.request.headers["x-countly-app-key"]).to.equal(undefined);
                });
                cy.task("otlpRequests").then((requests) => {
                    expect(requestsOf(requests, "traces").length, "requests to the Countly server").to.equal(0);
                });
            });
        });
    });

    it("Uses the default for an invalid value and warns about it", () => {
        const log = watchLog();
        startOtel({ sampleRate: 2, maxQueueSize: 0, maxBatchSize: "5", scheduledDelayMillis: 10, attributeCountLimit: -1, attributeValueLengthLimit: 1.5, headers: "x", resourceAttributes: [], autoInstrument: "yes", colour: 1 }, log.option, () => {
            ["sampleRate", "maxQueueSize", "maxBatchSize", "scheduledDelayMillis", "attributeCountLimit", "attributeValueLengthLimit", "headers", "resourceAttributes", "autoInstrument", "colour"].forEach((name) => {
                expect(log.lines.filter((line) => line.indexOf("otel.init") !== -1 && line.indexOf(name) !== -1).length, "warnings about " + name).to.equal(1);
            });
            Countly.otel.startSpan("still works").end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["still works"]);
            });
        });
    });

    ["not a url", "ftp://example.com", "https://user:pass@example.com", "https://example.com/?a=1", 5].forEach((endpoint) => {
        it("Stays off with the invalid endpoint [" + endpoint + "], as the data could go to the wrong place", () => {
            const log = watchLog();
            startOtel({ endpoint }, log.option, () => {
                expect(Countly.otel.isActive()).to.equal(false);
                expect(log.lines.filter((line) => line.indexOf("otel.init, endpoint") !== -1).length).to.equal(1);
                Countly.otel.startSpan("a").end();
                cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                    expect(requestsOf(requests, "traces").length).to.equal(0);
                });
            });
        });
    });

    [false, { enabled: false }, "on", 1].forEach((otel) => {
        it("Records nothing with otel: " + JSON.stringify(otel), () => {
            startOtel(otel, null, () => {
                expect(Countly.otel.isActive()).to.equal(false);
                const span = Countly.otel.startSpan("a");
                expect(span.traceparent()).to.equal("");
                span.setAttribute("a", 1).setAttributes({}).setStatus("ok").addEvent("e").recordException(new Error("x")).end();
                Countly.otel.recordMetric("m", 1);
                Countly.otel.emitLog("l");
                cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                    expect(requests.filter((request) => request.path.indexOf("/v2/v1/") === 0).length).to.equal(0);
                });
            });
        });
    });

    it("Works without an otel option, from the first call of Countly.otel", () => {
        startOtel(undefined, null, () => {
            Countly.otel.startSpan("a").end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.length).to.equal(1);
            });
        });
    });

    it("Ignores the otel option of a second init, as the SDK ignores that init", () => {
        startOtel({ resourceAttributes: { "service.name": "first" } }, null, (server) => {
            const fetchBefore = window.fetch;
            Countly.init({ app_key: APP_KEY, url: server, otel: { resourceAttributes: { "service.name": "second" }, autoInstrument: true } });
            expect(window.fetch, "fetch").to.equal(fetchBefore);
            Countly.otel.startSpan("a").end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.resource["service.name"])).to.deep.equal(["first"]);
            });
        });
    });

    it("Keeps metrics and log records made before init, and gives a span that records nothing", () => {
        hp.haltAndClearStorage(() => {
            cy.task("otlpStart").then((server) => {
                const before = Date.now();
                const span = Countly.otel.startSpan("too early");
                expect(span.traceparent()).to.equal("");
                span.end();
                expect(Countly.otel.isActive()).to.equal(false);
                Countly.otel.recordMetric("early.metric", 7);
                Countly.otel.emitLog("early line");
                Countly.q.push(["otel.emitLog", "queued line"]);
                cy.wait(50).then(() => {
                    Countly.init({ app_key: APP_KEY, url: server, test_mode: true, otel: {} });
                    Countly.otel.flush();
                    waitForRecords("logs", 2).then((lines) => {
                        expect(lines.map((line) => line.body)).to.deep.equal(["early line", "queued line"]);
                        expect(Number(lines[0].timeUnixNano) / 1e6, "the time of the call").to.be.within(before, before + 40);
                    });
                    waitForRecords("metrics", 1).then((points) => {
                        expect(points.map((point) => [point.name, point.value])).to.deep.equal([["early.metric", 7]]);
                    });
                });
            });
        });
    });

    it("Takes the option from Countly.otel on a page that configures the SDK with properties of Countly", () => {
        hp.haltAndClearStorage(() => {
            cy.task("otlpStart").then((server) => {
                const telemetry = Countly.otel;
                Object.assign(Countly, { app_key: APP_KEY, url: server, test_mode: true, otel: { resourceAttributes: { "service.name": "from-page" } } });
                Countly.init();
                expect(Countly.otel, "the functions").to.equal(telemetry);
                Countly.otel.startSpan("a").end();
                Countly.otel.flush();
                waitForRecords("traces", 1).then((spans) => {
                    expect(spans[0].resource["service.name"]).to.equal("from-page");
                });
            });
        });
    });

    it("Keeps the telemetry of two instances apart", () => {
        startOtel({ resourceAttributes: { "service.name": "main" } }, null, (server) => {
            const second = Countly.init({ app_key: "OTEL_SECOND", url: server, test_mode: true, device_id: "second-device", otel: { resourceAttributes: { "service.name": "second" } } });
            Countly.otel.startSpan("of main").end();
            second.otel.startSpan("of second").end();
            Countly.otel.flush();
            second.otel.flush();
            waitForRequests((requests) => requestsOf(requests, "traces").length === 2).then((requests) => {
                const keys = requestsOf(requests, "traces").map((request) => {
                    const span = JSON.parse(request.body).resourceSpans[0];
                    return [request.headers["x-countly-app-key"], span.scopeSpans[0].spans[0].name, span.resource.attributes.filter((entry) => entry.key === "service.name")[0].value.stringValue];
                }).sort();
                expect(keys).to.deep.equal([[APP_KEY, "of main", "main"], ["OTEL_SECOND", "of second", "second"]]);
            });
        });
    });

    it("Leaves the page's own OpenTelemetry setup alone", () => {
        startOtel({ autoInstrument: true }, null, () => {
            expect(globalThis[Symbol.for("opentelemetry.js.api.1")], "the global OpenTelemetry providers").to.equal(undefined);
        });
    });
});

describe("Countly.otel, spans", () => {
    it("Sends the kind, attributes of every type, events, the status and the times of a span", () => {
        startOtel({}, null, () => {
            const span = Countly.otel.startSpan("checkout", { kind: "client", startTimeMs: 1700000000000, attributes: { text: "a", whole: 3, part: 1.5, yes: true, no: false, list: ["a", "b"], nested: { x: 1 }, zero: 0, nothing: null } });
            expect(span.setAttribute("tier", "gold"), "chaining").to.equal(span);
            span.setAttributes({ whole: 4, more: "b" }).addEvent("paid", { amount: 10 }, 1700000000250).setStatus("ok");
            span.end(1700000000500.25);
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                const sent = spans[0];
                expect(sent.traceId).to.match(/^[0-9a-f]{32}$/);
                expect(sent.spanId).to.match(/^[0-9a-f]{16}$/);
                expect(sent.parentSpanId).to.equal(undefined);
                expect(sent.name).to.equal("checkout");
                expect(sent.kind).to.equal(3);
                expect(sent.startTimeUnixNano).to.equal(nanos(1700000000000));
                expect(sent.endTimeUnixNano).to.equal("1700000000500250000");
                expect(sent.attributes).to.deep.equal({ text: "a", whole: 4, part: 1.5, yes: true, no: false, list: ["a", "b"], nested: { x: 1 }, zero: 0, tier: "gold", more: "b" });
                expect(sent.events.length).to.equal(1);
                expect(sent.events[0].name).to.equal("paid");
                expect(sent.events[0].attributes).to.deep.equal({ amount: 10 });
                expect(sent.events[0].timeUnixNano).to.equal(nanos(1700000000250));
                expect(sent.status).to.deep.equal({ code: 1 });
            });
        });
    });

    it("Numbers the kinds as OTLP does, and takes an unknown one as internal", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            ["internal", "server", "client", "producer", "consumer", "CLIENT", "sideways"].forEach((kind) => Countly.otel.startSpan(kind, { kind }).end());
            Countly.otel.startSpan("none").end();
            Countly.otel.flush();
            waitForRecords("traces", 8).then((spans) => {
                expect(spans.map((span) => [span.name, span.kind])).to.deep.equal([["internal", 1], ["server", 2], ["client", 3], ["producer", 4], ["consumer", 5], ["CLIENT", 3], ["sideways", 1], ["none", 1]]);
                expect(log.lines.filter((line) => line.indexOf("sideways") !== -1).length).to.equal(1);
            });
        });
    });

    it("Puts child spans in the trace of their parent, also one made elsewhere", () => {
        startOtel({}, null, () => {
            const parent = Countly.otel.startSpan("parent");
            Countly.otel.startSpan("child", { parent }).end();
            parent.end();
            Countly.otel.startSpan("late child", { parent }).end();
            Countly.otel.startSpan("remote child", { traceId: "0AF7651916CD43DD8448EB211C80319C", parentSpanId: "b7ad6b7169203331" }).end();
            Countly.otel.startSpan("invalid parent", { traceId: "123", parentSpanId: "456" }).end();
            Countly.otel.flush();
            waitForRecords("traces", 5).then((spans) => {
                const by = spans.reduce((all, span) => Object.assign(all, { [span.name]: span }), {});
                expect([by.child.traceId, by.child.parentSpanId]).to.deep.equal([by.parent.traceId, by.parent.spanId]);
                expect([by["late child"].traceId, by["late child"].parentSpanId]).to.deep.equal([by.parent.traceId, by.parent.spanId]);
                expect([by["remote child"].traceId, by["remote child"].parentSpanId]).to.deep.equal(["0af7651916cd43dd8448eb211c80319c", "b7ad6b7169203331"]);
                expect(by["invalid parent"].parentSpanId).to.equal(undefined);
                expect(by["invalid parent"].traceId).to.match(/^[0-9a-f]{32}$/);
            });
        });
    });

    it("Records exceptions of every form and gives the span the status error", () => {
        startOtel({}, null, () => {
            [new TypeError("broken"), "only text", { name: "Custom", message: "own object" }, { message: "", name: "Empty" }, 42].forEach((error, index) => {
                Countly.otel.startSpan("e" + index).recordException(error).end();
            });
            const kept = Countly.otel.startSpan("nothing").recordException(null);
            kept.end();
            Countly.otel.flush();
            waitForRecords("traces", 6).then((spans) => {
                const read = spans.slice(0, 5).map((span) => [span.events[0].name, span.events[0].attributes["exception.type"], span.events[0].attributes["exception.message"], span.status.code]);
                expect(read).to.deep.equal([["exception", "TypeError", "broken", 2], ["exception", undefined, "only text", 2], ["exception", "Custom", "own object", 2], ["exception", "Empty", "", 2], ["exception", undefined, "42", 2]]);
                // browsers write a stack trace differently, but each names the file the error was made in
                expect(spans[0].events[0].attributes["exception.stacktrace"]).to.contain("otel_api.cy.js");
                expect(spans[0].status.message).to.equal("broken");
                expect([spans[5].events.length, spans[5].status.code]).to.deep.equal([0, undefined]);
            });
        });
    });

    it("Keeps the first end of a span, ignores what comes after it, and never sends one that did not end", () => {
        startOtel({}, null, () => {
            Countly.otel.startSpan("never ended");
            const span = Countly.otel.startSpan("ended", { startTimeMs: 1700000000000 });
            span.end(1700000001000);
            span.setAttribute("late", 1).addEvent("late").setStatus("error").end(1700000009000);
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((sent) => sent.name)).to.deep.equal(["ended"]);
                expect(spans[0].endTimeUnixNano).to.equal(nanos(1700000001000));
                expect([spans[0].attributes, spans[0].events, spans[0].status]).to.deep.equal([{}, [], {}]);
            });
        });
    });

    it("Never gives a span a negative duration, and uses the current time for an invalid one", () => {
        const before = Date.now();
        startOtel({}, null, () => {
            Countly.otel.startSpan("backwards", { startTimeMs: 1700000000000 }).end(1600000000000);
            Countly.otel.startSpan("invalid", { startTimeMs: "yesterday" }).end(NaN);
            Countly.otel.flush();
            waitForRecords("traces", 2).then((spans) => {
                expect(spans[0].endTimeUnixNano).to.equal(spans[0].startTimeUnixNano);
                expect(Number(spans[1].startTimeUnixNano) / 1e6).to.be.within(before - 1, Date.now() + 1);
                expect(Number(spans[1].endTimeUnixNano)).to.be.at.least(Number(spans[1].startTimeUnixNano));
            });
        });
    });

    it("Gives the W3C traceparent of a span", () => {
        startOtel({}, null, () => {
            const span = Countly.otel.startSpan("a");
            const header = span.traceparent();
            span.end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(header).to.equal("00-" + spans[0].traceId + "-" + spans[0].spanId + "-01");
            });
        });
    });

    it("Does not record a span without a name, nor an event without one", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            [undefined, "", 5, {}].forEach((name) => Countly.otel.startSpan(name).end());
            Countly.otel.startSpan("named").addEvent("").addEvent(null).end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => [span.name, span.events.length])).to.deep.equal([["named", 0]]);
                expect(log.lines.filter((line) => line.indexOf("otel.startSpan, the name") !== -1).length).to.equal(4);
                expect(log.lines.filter((line) => line.indexOf("otel.span.addEvent, the name") !== -1).length).to.equal(2);
            });
        });
    });

    it("Samples no trace at 0, every trace at 1 and a share in between, with the same decision for a whole trace", () => {
        startOtel({ sampleRate: 0 }, null, (server) => {
            const span = Countly.otel.startSpan("unsampled");
            expect(span.traceparent()).to.match(/^00-[0-9a-f]{32}-[0-9a-f]{16}-00$/);
            Countly.otel.startSpan("unsampled child", { parent: span }).end();
            Countly.otel.startSpan("remote", { traceId: "0af7651916cd43dd8448eb211c80319c", parentSpanId: "b7ad6b7169203331" }).end();
            span.end();
            Countly.otel.emitLog("logs are not sampled");
            Countly.otel.flush();
            waitForRecords("logs", 1).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length, "requests with spans at 0").to.equal(0);
            });
            hp.haltAndClearStorage(() => {
                Countly.init({ app_key: APP_KEY, url: server, test_mode: true, otel: { sampleRate: 0.5 } });
                let sampled = 0;
                for (let i = 0; i < 400; i++) {
                    const root = Countly.otel.startSpan("root");
                    const child = Countly.otel.startSpan("child", { parent: root });
                    expect(child.traceparent().slice(-2)).to.equal(root.traceparent().slice(-2));
                    sampled += root.traceparent().slice(-2) === "01" ? 1 : 0;
                    child.end();
                    root.end();
                }
                // 400 traces at one half stay within these bounds but for one run in a million
                expect(sampled).to.be.within(150, 250);
                Countly.otel.flush();
                waitForRecords("traces", sampled * 2).then((spans) => {
                    expect(spans.length).to.equal(sampled * 2);
                    expect(spans.filter((span) => span.traceState !== "ot=th:8").length, "spans that do not stand for 2").to.equal(0);
                });
            });
        });
    });

    it("Below a sampleRate of 1, still sends a trace that failed, threw or was slow, and says it stands for itself", () => {
        startOtel({ sampleRate: 0, keepSlowerThanMs: 1000 }, null, (server) => {
            const failed = Countly.otel.startSpan("failed");
            Countly.otel.startSpan("failed child", { parent: failed }).end();
            failed.setStatus("error");
            failed.end();
            const threw = Countly.otel.startSpan("threw");
            threw.recordException(new Error("out of stock"));
            threw.end();
            Countly.otel.startSpan("slow", { startTimeMs: Date.now() - 1500 }).end();
            Countly.otel.startSpan("fine").end();
            const running = Countly.otel.startSpan("running");
            const underRunning = Countly.otel.startSpan("failed under a running span", { parent: running });
            underRunning.setStatus("error");
            underRunning.end();
            expect(running.traceparent().slice(-2), "the header keeps the share's decision").to.equal("00");
            Countly.otel.flush();
            waitForRecords("traces", 5).then(() => {
                running.end();
                Countly.otel.flush();
                return waitForRecords("traces", 6);
            }).then(() => cy.wait(500)).then(() => cy.task("otlpRequests")).then((requests) => {
                const spans = recordsOf(requests, "traces");
                expect(spans.map((span) => span.name).sort()).to.deep.equal(["failed", "failed child", "failed under a running span", "running", "slow", "threw"]);
                spans.forEach((span) => {
                    expect(span.traceState, span.name).to.equal("ot=th:0");
                    expect(span.flags & 1, span.name + " sampled").to.equal(1);
                });
                hp.haltAndClearStorage(() => {
                    Countly.init({ app_key: APP_KEY, url: server, test_mode: true, otel: {} });
                    Countly.otel.startSpan("at 1").end();
                    Countly.otel.flush();
                    waitForRecords("traces", (records) => records.some((span) => span.name === "at 1")).then((records) => {
                        expect(records.find((span) => span.name === "at 1").traceState || "", "no trace state at 1").to.equal("");
                    });
                });
            });
        });
    });
});

describe("Countly.otel, metrics", () => {
    it("Sends the last value of a gauge and the sum of a counter, each with its unit and attributes", () => {
        startOtel({}, null, () => {
            const options = { type: "counter", unit: "1", description: "clicks on buy", attributes: { page: "home" } };
            Countly.otel.recordMetric("cart.size", 3, { unit: "{item}", description: "items in the cart" });
            Countly.otel.recordMetric("cart.size", 5, { unit: "{item}" });
            Countly.otel.recordMetric("clicks", 2, options);
            Countly.otel.recordMetric("clicks", 3, options);
            Countly.otel.recordMetric("clicks", 10, Object.assign({}, options, { attributes: { page: "cart" } }));
            Countly.otel.flush();
            waitForRecords("metrics", 3).then((points) => {
                const read = points.map((point) => [point.name, point.type, point.unit, point.description, point.value, point.attributes, point.temporality, point.monotonic]);
                expect(read).to.deep.equal([
                    ["cart.size", "gauge", "{item}", "items in the cart", 5, {}, undefined, undefined],
                    ["clicks", "counter", "1", "clicks on buy", 5, { page: "home" }, 1, true],
                    ["clicks", "counter", "1", "clicks on buy", 10, { page: "cart" }, 1, true]
                ]);
            });
        });
    });

    it("Sends what a counter rose by since the last time, and nothing when it did not", () => {
        startOtel({}, null, () => {
            Countly.otel.recordMetric("clicks", 2, { type: "counter" });
            cy.wrap(Countly.otel.flush()).then(() => {
                Countly.otel.recordMetric("clicks", 3, { type: "counter" });
                return Countly.otel.flush();
            }).then(() => Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "metrics").length).to.equal(2);
            });
            waitForRecords("metrics", 2).then((points) => {
                expect(points.map((point) => point.value)).to.deep.equal([2, 3]);
                expect(Number(points[1].start), "the second starts where the first ended").to.be.at.least(Number(points[0].time));
            });
        });
    });

    it("Takes 0, negative gauges, fractions and very large values, and refuses what is not a finite number", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            const values = { zero: 0, negative: -5, part: 0.1, large: Number.MAX_VALUE, small: 5e-324, beyond: 9007199254740993 };
            Object.keys(values).forEach((name) => Countly.otel.recordMetric(name, values[name]));
            [NaN, Infinity, -Infinity, "5", null, undefined, {}].forEach((value) => Countly.otel.recordMetric("refused", value));
            Countly.otel.recordMetric("refused", -1, { type: "counter" });
            Countly.otel.recordMetric("refused", 1, { type: "histogram" });
            [undefined, "", "1st", "with space", 5, "x".repeat(256)].forEach((name) => Countly.otel.recordMetric(name, 1));
            Countly.otel.flush();
            waitForRecords("metrics", 6).then((points) => {
                expect(points.reduce((all, point) => Object.assign(all, { [point.name]: point.value }), {})).to.deep.equal(values);
                expect(log.lines.filter((line) => line.indexOf("otel.recordMetric") !== -1).length).to.equal(15);
            });
        });
    });
});

describe("Countly.otel, log records", () => {
    it("Numbers the severities as OpenTelemetry does, with info as the default", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            ["trace", "debug", "info", "warn", "error", "fatal", "ERROR", "loud"].forEach((severity) => Countly.otel.emitLog(severity, { severity }));
            Countly.otel.emitLog("none");
            Countly.otel.emitLog("by number", { severityNumber: 18 });
            Countly.otel.emitLog("invalid number", { severityNumber: 25 });
            Countly.otel.flush();
            waitForRecords("logs", 11).then((lines) => {
                expect(lines.map((line) => [line.body, line.severityNumber, line.severityText])).to.deep.equal([
                    ["trace", 1, "TRACE"], ["debug", 5, "DEBUG"], ["info", 9, "INFO"], ["warn", 13, "WARN"], ["error", 17, "ERROR"], ["fatal", 21, "FATAL"],
                    ["ERROR", 17, "ERROR"], ["loud", 9, "INFO"], ["none", 9, "INFO"], ["by number", 18, "ERROR"], ["invalid number", 9, "INFO"]
                ]);
                expect(log.lines.filter((line) => line.indexOf("otel.emitLog") !== -1).length).to.equal(2);
            });
        });
    });

    it("Takes text, numbers, booleans, lists, objects and errors, with attributes and the span it belongs to", () => {
        startOtel({}, null, () => {
            const span = Countly.otel.startSpan("a");
            ["text", 5, false, ["a", 1], { a: { b: 1 } }].forEach((body) => Countly.otel.emitLog(body));
            Countly.otel.emitLog(new RangeError("too far"), { severity: "error", span, attributes: { page: "home" } });
            [undefined, null, "", NaN].forEach((body) => Countly.otel.emitLog(body));
            span.end();
            Countly.otel.flush();
            waitForRecords("logs", 6).then((lines) => {
                expect(lines.map((line) => line.body)).to.deep.equal(["text", 5, false, ["a", 1], { a: { b: 1 } }, "too far"]);
                expect(lines.slice(0, 5).map((line) => line.traceId)).to.deep.equal([undefined, undefined, undefined, undefined, undefined]);
                expect([lines[5].attributes["exception.type"], lines[5].attributes["exception.message"], lines[5].attributes.page]).to.deep.equal(["RangeError", "too far", "home"]);
                waitForRecords("traces", 1).then((spans) => {
                    expect([lines[5].traceId, lines[5].spanId]).to.deep.equal([spans[0].traceId, spans[0].spanId]);
                });
            });
        });
    });
});

describe("Countly.otel, limits and secrets", () => {
    it("Cuts long values and extra attributes, but keeps stack traces and log bodies longer", () => {
        startOtel({ attributeCountLimit: 3, attributeValueLengthLimit: 10 }, null, () => {
            const given = { a: "x".repeat(50), b: ["y".repeat(50)], c: 1, d: 2, e: 3 };
            const error = new Error("m".repeat(50));
            error.stack = "s".repeat(20000);
            Countly.otel.startSpan("a", { attributes: given }).recordException(error).end();
            Countly.otel.recordMetric("m", 1, { attributes: given });
            Countly.otel.emitLog("l".repeat(20000), { attributes: given });
            expect(given.a.length, "the object of the app").to.equal(50);
            Countly.otel.flush();
            const cut = { a: "x".repeat(10), b: ["y".repeat(10)], c: 1 };
            waitForRecords("traces", 1).then((spans) => {
                expect(spans[0].attributes).to.deep.equal(cut);
                expect(spans[0].droppedAttributesCount).to.equal(2);
                expect(spans[0].events[0].attributes["exception.message"].length).to.equal(10);
                expect(spans[0].events[0].attributes["exception.stacktrace"].length).to.equal(16384);
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(points[0].attributes).to.deep.equal(cut);
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines[0].attributes).to.deep.equal(cut);
                expect(lines[0].droppedAttributesCount).to.equal(2);
                expect(lines[0].body.length).to.equal(16384);
            });
        });
    });

    it("Leaves out values that cannot be sent, and never throws for an object of the app that does", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            const circular = { name: "c" };
            circular.self = circular;
            const throwing = {};
            Object.defineProperty(throwing, "bad", { enumerable: true, get: () => {
                throw new Error("no");
            } });
            Countly.otel.startSpan("a", { attributes: { fn: () => {}, nan: NaN, symbol: Symbol("s"), when: new Date(0), ok: 1 } }).setAttributes(throwing).setAttributes("text").end();
            Countly.otel.startSpan("b", { attributes: circular }).setStatus(Symbol("s")).end(Symbol("s"));
            Countly.otel.recordMetric(Symbol("s"), Object.create(null));
            Countly.otel.flush();
            waitForRecords("traces", 2).then((spans) => {
                expect(spans[0].attributes).to.deep.equal({ when: "1970-01-01T00:00:00.000Z", ok: 1 });
                expect(spans[1].attributes.name).to.equal("c");
                ["[fn]", "[nan]", "[symbol]", "could not read the attribute [bad]", "attributes must be an object"].forEach((text) => {
                    expect(log.lines.filter((line) => line.indexOf(text) !== -1).length, text).to.equal(1);
                });
            });
        });
    });

    it("Never sends half of an emoji, neither from a long text it cuts nor from the app", () => {
        startOtel({ attributeValueLengthLimit: 4 }, null, () => {
            Countly.otel.startSpan("abc\ud83d\ude80", { attributes: { cut: "abc\ud83d\ude80", whole: "ab\ud83d\ude80", given: "a\udc00b" } }).end();
            Countly.otel.emitLog("x".repeat(16383) + "\ud83d\ude80");
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans[0].name).to.equal("abc\ufffd");
                expect(spans[0].attributes).to.deep.equal({ cut: "abc\ufffd", whole: "ab\ud83d\ude80", given: "a\ufffdb" });
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines[0].body.slice(-2)).to.equal("x\ufffd");
            });
            cy.task("otlpRequests").then((requests) => {
                expect(requests.filter((request) => /\\ud[89a-f]/i.test(request.body)).length, "requests with half a character").to.equal(0);
            });
        });
    });

    it("Loses only the attribute it cannot read, also inside an object", () => {
        startOtel({}, null, () => {
            const unreadable = () => {
                throw new Error("no");
            };
            const attributes = { "cart.size": 3, inner: { kept: true } };
            Object.defineProperty(attributes, "bad", { enumerable: true, get: unreadable });
            Object.defineProperty(attributes.inner, "bad", { enumerable: true, get: unreadable });
            Countly.otel.startSpan("a", { attributes }).end();
            Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans[0].attributes).to.deep.equal({ "cart.size": 3, inner: { kept: true } });
            });
        });
    });

    it("Takes objects that refer to each other without holding up the page or sending megabytes", () => {
        startOtel({}, null, () => {
            const people = Array.from({ length: 60 }, (_, i) => ({ name: "p" + i }));
            people.forEach((person) => people.forEach((friend, i) => {
                person["friend" + i] = friend;
            }));
            const startedAt = performance.now();
            Countly.otel.emitLog("l", { attributes: { person: people[0] } });
            Countly.otel.emitLog(people[0]);
            expect(performance.now() - startedAt, "milliseconds").to.be.below(1000);
            Countly.otel.flush();
            waitForRecords("logs", 2).then((lines) => {
                expect(lines[0].attributes.person.name).to.equal("p0");
                expect(lines[1].body.name).to.equal("p0");
            });
            cy.task("otlpRequests").then((requests) => {
                expect(Math.max(...requests.map((request) => request.body.length)), "characters of the largest request").to.be.below(2 * 1024 * 1024);
            });
        });
    });

    it("Takes secrets out of the URLs in error messages, stack traces and a status, and keeps the line numbers", () => {
        startOtel({}, null, () => {
            const error = new TypeError("Failed to fetch https://ann:secret@shop.example.com/a?token=abc");
            error.stack = "TypeError: Failed\n    at pay (https://shop.example.com/reset?token=abc:12:34)\n    at https://shop.example.com/a.js:5:6";
            Countly.otel.startSpan("a").recordException(error).end();
            Countly.otel.startSpan("b").setStatus("error", "GET /a?reset_token=abc&page=2 failed").end();
            Countly.otel.emitLog(error);
            Countly.otel.emitLog("what the app writes itself stays: /a?token=kept");
            Countly.otel.flush();
            const message = "Failed to fetch https://REDACTED@shop.example.com/a?token=REDACTED";
            const stack = "TypeError: Failed\n    at pay (https://shop.example.com/reset?token=REDACTED:12:34)\n    at https://shop.example.com/a.js:5:6";
            waitForRecords("traces", 2).then((spans) => {
                expect(spans[0].events[0].attributes).to.deep.equal({ "exception.type": "TypeError", "exception.message": message, "exception.stacktrace": stack });
                expect(spans[0].status.message).to.equal(message);
                expect(spans[1].status.message).to.equal("GET /a?reset_token=REDACTED&page=2 failed");
            });
            waitForRecords("logs", 2).then((lines) => {
                expect(lines.map((line) => line.body)).to.deep.equal([message, "what the app writes itself stays: /a?token=kept"]);
                expect(lines[0].attributes["exception.stacktrace"]).to.equal(stack);
            });
        });
    });

    it("Takes secrets out of the URL attributes of every signal", () => {
        const urls = {
            "/a?api_token=abc&x-api-key=abc&access_key=abc&csrf_token=abc&monkey=1": "/a?api_token=REDACTED&x-api-key=REDACTED&access_key=REDACTED&csrf_token=REDACTED&monkey=1",
            "https://shop.example.com/a?token=abc&page=2": "https://shop.example.com/a?token=REDACTED&page=2",
            "https://ann:secret@shop.example.com/": "https://REDACTED@shop.example.com/",
            "https://shop.example.com/#access_token=abc&state=1": "https://shop.example.com/#access_token=REDACTED&state=1",
            "/a?next=%2Fb%3FapiKey%3Dabc%26x%3D1": "/a?next=%2Fb%3FapiKey%3DREDACTED%26x%3D1",
            "/a?Client-Secret=abc": "/a?Client-Secret=REDACTED",
            "/a?page=1&sort=name": "/a?page=1&sort=name"
        };
        startOtel({}, null, () => {
            Object.keys(urls).forEach((url) => {
                Countly.otel.startSpan("a", { attributes: { "url.full": url } }).addEvent("e", { "http.url": url }).end();
            });
            Countly.otel.emitLog("l", { attributes: { "url.query": "password=abc&a=1", note: "token=kept" } });
            Countly.otel.recordMetric("m", 1, { attributes: { "http.target": "/a?sig=abc" } });
            Countly.otel.flush();
            waitForRecords("traces", 7).then((spans) => {
                expect(spans.map((span) => span.attributes["url.full"])).to.deep.equal(Object.values(urls));
                expect(spans.map((span) => span.events[0].attributes["http.url"])).to.deep.equal(Object.values(urls));
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines[0].attributes).to.deep.equal({ "url.query": "password=REDACTED&a=1", note: "token=kept" });
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(points[0].attributes).to.deep.equal({ "http.target": "/a?sig=REDACTED" });
            });
        });
    });
});

describe("Countly.otel.reportTrace", () => {
    it("Turns performance traces into spans and leaves report_trace and its request as they are", () => {
        startOtel({}, null, () => {
            const trace = { type: "network", name: "/api/checkout", stz: 1700000000000, etz: 1700000000450, apm_metrics: { response_time: 450, response_code: 503 }, apm_attr: { region: "eu" } };
            const copy = JSON.parse(JSON.stringify(trace));
            Countly.otel.reportTrace(trace);
            Countly.otel.reportTrace({ type: "device", name: "app_start", stz: 1700000001000, etz: 1700000002000, apm_metrics: { duration: 1000 } }, { traceId: "0af7651916cd43dd8448eb211c80319c", parentSpanId: "b7ad6b7169203331" });
            [null, {}, { name: "a", stz: 1 }, { name: "a", stz: "1", etz: 2 }].forEach((invalid) => Countly.otel.reportTrace(invalid));
            expect(trace, "the trace of the app").to.deep.equal(copy);
            Countly.report_trace(trace);
            Countly.otel.flush();
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.length).to.equal(2);
                expect([spans[0].name, spans[0].kind, spans[0].startTimeUnixNano, spans[0].endTimeUnixNano]).to.deep.equal(["/api/checkout", 3, nanos(1700000000000), nanos(1700000000450)]);
                expect(spans[0].attributes).to.deep.equal({ region: "eu", "apm.response_time": 450, "apm.response_code": 503, "http.response.status_code": 503 });
                expect(spans[0].status.code).to.equal(2);
                expect([spans[1].kind, spans[1].traceId, spans[1].parentSpanId, spans[1].attributes["apm.duration"]]).to.deep.equal([1, "0af7651916cd43dd8448eb211c80319c", "b7ad6b7169203331", 1000]);
            });
            cy.fetch_local_request_queue(APP_KEY).then((queue) => {
                const reported = queue.filter((request) => request.apm).map((request) => JSON.parse(request.apm));
                expect(reported.length, "requests of report_trace").to.equal(1);
                expect(reported[0].apm_metrics).to.deep.equal(copy.apm_metrics);
            });
        });
    });
});
