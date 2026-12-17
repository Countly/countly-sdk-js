/* eslint-disable require-jsdoc */
// How telemetry gets to the server: in batches by size and by time, and what happens when the server or the network fails.
var Countly = require("../../Countly.otel.js");
const { recordsOf, requestsOf, startOtel, waitForRecords, waitForRequests, watchLog } = require("../support/otel_helper");

const TRACES = "/v2/v1/traces";

/**
 * Records spans that are done
 * @param {number} count - how many
 * @param {string} prefix - their names are this and their number
 * @param {Object=} attributes - attributes of each
 */
function recordSpans(count, prefix, attributes) {
    for (let i = 0; i < count; i++) {
        Countly.otel.startSpan(prefix + i, { attributes }).end();
    }
}

/**
 * Sets whether the browser says it is online, and tells the page about a change
 * @param {boolean} online - whether it is
 */
function setOnline(online) {
    Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
    window.dispatchEvent(new Event(online ? "online" : "offline"));
}

describe("Countly.otel, batches", () => {
    after(() => {
        cy.task("otlpStop");
    });

    it("Sends a batch as soon as maxBatchSize records wait, and never more in one request", () => {
        startOtel({ maxBatchSize: 10, scheduledDelayMillis: 600000 }, null, () => {
            recordSpans(25, "s");
            waitForRequests((requests) => requestsOf(requests, "traces").length === 3).then((requests) => {
                const sizes = requestsOf(requests, "traces").map((request) => recordsOf([request], "traces").length);
                expect(sizes).to.deep.equal([10, 10, 5]);
                expect(recordsOf(requests, "traces").map((span) => span.name)).to.deep.equal(Array.from({ length: 25 }, (_, i) => "s" + i));
            });
        });
    });

    it("Sends fewer records after scheduledDelayMillis, without a call of flush, and then rests", () => {
        startOtel({ scheduledDelayMillis: 1000 }, null, () => {
            const recordedAt = Date.now();
            Countly.otel.startSpan("a").end();
            Countly.otel.recordMetric("m", 1);
            Countly.otel.emitLog("l");
            waitForRequests((requests) => ["traces", "metrics", "logs"].every((signal) => requestsOf(requests, signal).length === 1)).then((requests) => {
                expect(requestsOf(requests, "traces")[0].at - recordedAt, "milliseconds until the request").to.be.at.least(950);
            });
            // two more rounds would fit in this time
            cy.wait(2500).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(["traces", "metrics", "logs"].map((signal) => requestsOf(requests, signal).length)).to.deep.equal([1, 1, 1]);
            });
        });
    });

    it("Resolves flush once the server has answered, and with nothing to send", () => {
        startOtel({}, null, () => {
            cy.wrap(Countly.otel.flush()).then(() => cy.task("otlpReply", [{ status: 200, delay: 700 }])).then(() => {
                Countly.otel.startSpan("a").end();
                const startedAt = Date.now();
                return Countly.otel.flush().then(() => Date.now() - startedAt);
            }).then((took) => {
                expect(took).to.be.at.least(690);
            });
        });
    });

    it("Splits records that are more than a megabyte together over several requests", () => {
        startOtel({ attributeValueLengthLimit: 20000 }, null, () => {
            recordSpans(100, "s", { text: "x".repeat(20000) });
            Countly.otel.flush();
            waitForRecords("traces", 100).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(Array.from({ length: 100 }, (_, i) => "s" + i));
            });
            cy.task("otlpRequests").then((requests) => {
                const sizes = requestsOf(requests, "traces").map((request) => request.body.length);
                expect(sizes.length).to.be.at.least(2);
                expect(Math.max(...sizes)).to.be.at.most(1024 * 1024);
            });
        });
    });

    it("Drops the oldest records of a full queue and says how many", () => {
        const log = watchLog();
        startOtel({ maxQueueSize: 20, maxBatchSize: 20 }, log.option, () => {
            recordSpans(35, "s");
            cy.wrap(Countly.otel.flush()).then(() => waitForRecords("traces", 20)).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(Array.from({ length: 20 }, (_, i) => "s" + (i + 15)));
                expect(log.lines.filter((line) => line.indexOf("dropped 15 spans") !== -1).length).to.equal(1);
            });
        });
    });
});

describe("Countly.otel, answers of the server", () => {
    [400, 401, 404, 413, 415, 500].forEach((status) => {
        it("Drops a batch the server refuses with " + status + ", says so and goes on", () => {
            const log = watchLog();
            startOtel({}, log.option, () => {
                cy.task("otlpReply", [{ status, body: "{\"message\":\"refused for a test\"}" }]).then(() => {
                    Countly.otel.startSpan("refused").end();
                    return Countly.otel.flush();
                }).then(() => {
                    Countly.otel.startSpan("next").end();
                    return Countly.otel.flush();
                }).then(() => cy.task("otlpRequests")).then((requests) => {
                    expect(requestsOf(requests, "traces").map((request) => request.status)).to.deep.equal([status, 200]);
                    expect(recordsOf(requests, "traces").map((span) => span.name)).to.deep.equal(["next"]);
                    expect(log.lines.filter((line) => line.indexOf("HTTP " + status) !== -1 && line.indexOf("refused for a test") !== -1).length).to.equal(1);
                });
            });
        });
    });

    [429, 502, 503, 504].forEach((status) => {
        it("Sends a batch again after " + status + ", when the Retry-After time is over", () => {
            startOtel({ scheduledDelayMillis: 1000 }, null, () => {
                cy.task("otlpReply", [{ status, headers: { "Retry-After": "2", "Access-Control-Expose-Headers": "Retry-After" }, path: TRACES }]).then(() => {
                    Countly.otel.startSpan("again").end();
                    Countly.otel.flush();
                });
                waitForRecords("traces", 1).then((spans) => {
                    expect(spans.map((span) => span.name)).to.deep.equal(["again"]);
                });
                cy.task("otlpRequests").then((requests) => {
                    const sent = requestsOf(requests, "traces");
                    expect(sent.map((request) => request.status)).to.deep.equal([status, 200]);
                    expect(sent[1].at - sent[0].at, "milliseconds between them").to.be.within(1950, 5000);
                });
            });
        });
    });

    it("Waits about 10 seconds when the page may not read Retry-After, as the server's answer has it today", () => {
        startOtel({ scheduledDelayMillis: 1000 }, null, () => {
            cy.task("otlpReply", [{ status: 503, headers: { "Retry-After": "1" }, path: TRACES }]).then(() => {
                Countly.otel.startSpan("again").end();
                Countly.otel.flush();
            });
            waitForRequests((requests) => requestsOf(requests, "traces").length === 2).then((requests) => {
                const sent = requestsOf(requests, "traces");
                expect(sent.length).to.equal(2);
                expect(sent[1].at - sent[0].at).to.be.within(7900, 14000);
            });
        });
    });

    it("Keeps its pause when the page is hidden again and again, and sends once the page is left", () => {
        startOtel({}, null, () => {
            const change = (type) => {
                Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
                window.dispatchEvent(new Event(type));
                delete document.visibilityState;
            };
            const tracesSent = () => cy.task("otlpRequests").then((requests) => requestsOf(requests, "traces").map((request) => request.status));
            cy.task("otlpReply", [{ status: 429, headers: { "Retry-After": "3600", "Access-Control-Expose-Headers": "Retry-After" }, path: TRACES }]).then(() => {
                Countly.otel.startSpan("held").end();
                return Countly.otel.flush();
            }).then(() => {
                [1, 2, 3].forEach(() => change("visibilitychange"));
            });
            cy.wait(500);
            tracesSent().should("deep.equal", [429]).then(() => change("pagehide"));
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["held"]);
            });
        });
    });

    it("Keeps the order and the newest records when requests that went out together fail, as one failure", () => {
        const log = watchLog();
        const lines = [];
        const option = { log_listener: (message, level) => {
            lines.push(message);
            log.option.log_listener(message, level);
        } };
        startOtel({ maxQueueSize: 60, maxBatchSize: 10, scheduledDelayMillis: 60000 }, option, () => {
            const busy = Array.from({ length: 6 }, (_, i) => ({ status: 503, path: TRACES, delay: i * 30 }));
            cy.task("otlpReply", busy).then(() => {
                recordSpans(60, "s");
                window.dispatchEvent(new Event("pagehide"));
            });
            waitForRequests((requests) => requestsOf(requests, "traces").filter((request) => request.status === 503).length >= 6);
            cy.wrap(lines).should((all) => {
                expect(all.filter((line) => line.indexOf("not sent yet") !== -1).length).to.be.at.least(6);
            }).then((all) => {
                all.filter((line) => line.indexOf("not sent yet") !== -1).forEach((line) => {
                    expect(Number(/in (\d+) s/.exec(line)[1]), "seconds of the pause").to.be.at.most(12);
                });
                for (let i = 60; i < 70; i++) {
                    Countly.otel.startSpan("s" + i).end();
                }
                return Countly.otel.flush();
            });
            waitForRecords("traces", 60).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(Array.from({ length: 60 }, (_, i) => "s" + (i + 10)));
                expect(log.lines.filter((line) => line.indexOf("dropped 10 spans") !== -1).length).to.equal(1);
            });
        });
    });

    it("Does not hold one signal back while another one fails", () => {
        startOtel({ scheduledDelayMillis: 1000 }, null, () => {
            cy.task("otlpReply", [{ status: 503, headers: { "Retry-After": "600", "Access-Control-Expose-Headers": "Retry-After" }, path: TRACES }]).then(() => {
                Countly.otel.startSpan("waits").end();
                return Countly.otel.flush();
            }).then(() => {
                Countly.otel.emitLog("goes on");
            });
            waitForRecords("logs", 1).then((lines) => {
                expect(lines.map((line) => line.body)).to.deep.equal(["goes on"]);
            });
            cy.task("otlpRequests").then((requests) => {
                expect(requestsOf(requests, "traces").length, "requests with spans").to.equal(1);
                return Countly.otel.flush();
            });
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name), "with an explicit flush").to.deep.equal(["waits"]);
            });
        });
    });

    it("Says what the server left out of a batch it took, and does not send it again", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            cy.task("otlpReply", [{ status: 200, body: "{\"partialSuccess\":{\"rejectedSpans\":\"2\",\"errorMessage\":\"too deep\"}}" }]).then(() => {
                recordSpans(3, "s");
                return Countly.otel.flush();
            }).then(() => Countly.otel.flush()).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length).to.equal(1);
                expect(log.lines.filter((line) => line.indexOf("left out 2 spans: too deep") !== -1).length).to.equal(1);
            });
        });
    });

    it("Takes an answer that is empty or not JSON as taken", () => {
        const log = watchLog();
        startOtel({}, log.option, () => {
            cy.task("otlpReply", [{ status: 200, body: "<html>" }]).then(() => {
                Countly.otel.startSpan("a").end();
                return Countly.otel.flush();
            }).then(() => {
                expect(log.lines.filter((line) => line.indexOf("otel.") !== -1)).to.deep.equal([]);
            });
        });
    });
});

describe("Countly.otel, failures of the network", () => {
    afterEach(() => {
        delete window.navigator.onLine;
    });

    it("Keeps a batch whose connection broke and sends it with the next flush", () => {
        startOtel({}, null, () => {
            cy.task("otlpReply", [{ hangUp: true, path: TRACES }]).then(() => {
                Countly.otel.startSpan("broken connection").end();
                return Countly.otel.flush();
            }).then(() => {
                Countly.otel.startSpan("later").end();
                return Countly.otel.flush();
            }).then(() => waitForRecords("traces", 2)).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["broken connection", "later"]);
            });
        });
    });

    it("Waits while the browser is offline, keeps the newest records, adds the metrics up, and sends once it is online", () => {
        startOtel({ maxQueueSize: 5, maxBatchSize: 5, scheduledDelayMillis: 1000 }, null, () => {
            setOnline(false);
            recordSpans(8, "s");
            Countly.otel.recordMetric("clicks", 1, { type: "counter" });
            cy.wait(1500).then(() => {
                Countly.otel.recordMetric("clicks", 2, { type: "counter" });
                return Countly.otel.flush();
            }).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length + requestsOf(requests, "metrics").length, "requests while offline").to.equal(0);
                setOnline(true);
            });
            waitForRecords("traces", 5).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["s3", "s4", "s5", "s6", "s7"]);
            });
            waitForRecords("metrics", 1).then((points) => {
                expect(points.map((point) => [point.name, point.value])).to.deep.equal([["clicks", 3]]);
            });
        });
    });

    it("Gives up a request without an answer after 15 seconds and sends the batch again", () => {
        startOtel({}, null, () => {
            cy.task("otlpReply", [{ status: 200, delay: 20000, path: TRACES }]).then(() => {
                Countly.otel.startSpan("slow").end();
                const startedAt = Date.now();
                return cy.wrap(Countly.otel.flush().then(() => Date.now() - startedAt), { timeout: 19000 });
            }).then((took) => {
                expect(took).to.be.within(14900, 18000);
                return Countly.otel.flush();
            }).then(() => cy.task("otlpRequests")).then((requests) => {
                expect(requestsOf(requests, "traces").length).to.equal(2);
            });
        });
    });

    it("Never rejects flush and never raises an unhandled rejection", () => {
        const unhandled = [];
        const listener = (event) => unhandled.push(String(event.reason));
        window.addEventListener("unhandledrejection", listener);
        startOtel({}, null, () => {
            cy.task("otlpReply", [{ hangUp: true }, { hangUp: true }, { hangUp: true }]).then(() => {
                Countly.otel.startSpan("a").end();
                Countly.otel.recordMetric("m", 1);
                Countly.otel.emitLog("l");
                return Countly.otel.flush();
            }).then(() => {
                window.removeEventListener("unhandledrejection", listener);
                expect(unhandled).to.deep.equal([]);
            });
        });
    });
});
