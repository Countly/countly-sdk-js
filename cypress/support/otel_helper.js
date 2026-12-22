// What the tests of the OpenTelemetry build share: they start the SDK against the stand-in server of
// cypress/plugins/otlp_server.js and read the telemetry that arrived there as plain objects.
var Countly = require("../../Countly.otel.js");
var hp = require("./helper");

const APP_KEY = "OTEL_APP_KEY";
const DEADLINE = 15000;

/**
 * A value of OTLP JSON as a plain one
 * @param {Object} value - AnyValue
 * @returns {*} the value
 */
function plainValue(value) {
    if (value.arrayValue) {
        return value.arrayValue.values.map(plainValue);
    }
    if (value.kvlistValue) {
        return plainAttributes(value.kvlistValue.values);
    }
    return Object.values(value)[0];
}

/**
 * A list of OTLP attributes as an object
 * @param {Array} attributes - list of key and value
 * @returns {Object} values by name
 */
function plainAttributes(attributes) {
    return (attributes || []).reduce((all, entry) => Object.assign(all, { [entry.key]: plainValue(entry.value) }), {});
}

const readers = {
    traces: (body) => body.resourceSpans.flatMap((group) => group.scopeSpans.flatMap((scope) => scope.spans.map((span) => Object.assign({}, span, {
        attributes: plainAttributes(span.attributes),
        events: (span.events || []).map((event) => Object.assign({}, event, { attributes: plainAttributes(event.attributes) })),
        resource: plainAttributes(group.resource.attributes),
        scope: scope.scope
    })))),
    logs: (body) => body.resourceLogs.flatMap((group) => group.scopeLogs.flatMap((scope) => scope.logRecords.map((record) => Object.assign({}, record, {
        body: record.body && plainValue(record.body),
        attributes: plainAttributes(record.attributes),
        resource: plainAttributes(group.resource.attributes),
        scope: scope.scope
    })))),
    metrics: (body) => body.resourceMetrics.flatMap((group) => group.scopeMetrics.flatMap((scope) => scope.metrics.flatMap((metric) => {
        const data = metric.gauge || metric.sum;
        return data.dataPoints.map((point) => ({
            name: metric.name,
            unit: metric.unit,
            description: metric.description,
            type: metric.gauge ? "gauge" : "counter",
            temporality: data.aggregationTemporality,
            monotonic: data.isMonotonic,
            value: point.asDouble,
            start: point.startTimeUnixNano,
            time: point.timeUnixNano,
            attributes: plainAttributes(point.attributes),
            resource: plainAttributes(group.resource.attributes),
            scope: scope.scope
        }));
    })))
};

/**
 * The telemetry requests of a signal among those that arrived
 * @param {Array} requests - as the otlpRequests task gives them
 * @param {string} signal - traces, metrics or logs
 * @returns {Array} the requests
 */
function requestsOf(requests, signal) {
    return requests.filter((request) => request.method === "POST" && request.path === "/v2/v1/" + signal);
}

/**
 * The records the server took, in the order they arrived
 * @param {Array} requests - as the otlpRequests task gives them
 * @param {string} signal - traces, metrics or logs
 * @returns {Array} the records with plain attributes and resource; those of refused requests are left out
 */
function recordsOf(requests, signal) {
    return requestsOf(requests, signal).filter((request) => request.status === 200).flatMap((request) => readers[signal](JSON.parse(request.body)));
}

/**
 * Asks the server for its requests until they are enough, for 15 seconds at most from when the test gets to this step
 * @param {Function} isEnough - takes the requests, tells whether to stop asking
 * @returns {Cypress.Chainable<Array>} the requests that arrived until then
 */
function waitForRequests(isEnough) {
    let end = 0;
    const ask = () => cy.task("otlpRequests", null, { log: false }).then((requests) => {
        end = end || Date.now() + DEADLINE;
        if (isEnough(requests) || Date.now() > end) {
            return cy.wrap(requests, { log: false });
        }
        return cy.wait(100, { log: false }).then(ask);
    });
    return ask();
}

/**
 * Waits for records of a signal
 * @param {string} signal - traces, metrics or logs
 * @param {number|Function} enough - how many, or a function that takes them and tells whether they are enough
 * @returns {Cypress.Chainable<Array>} the records that arrived
 */
function waitForRecords(signal, enough) {
    const isEnough = typeof enough === "function" ? enough : (records) => records.length >= enough;
    return waitForRequests((requests) => isEnough(recordsOf(requests, signal))).then((requests) => recordsOf(requests, signal));
}

/**
 * Starts the SDK afresh against an empty stand-in server
 * @param {*} otel - the otel option
 * @param {Object|null} extra - more init options
 * @param {Function} test - called with the server's URL once the SDK runs
 */
function startOtel(otel, extra, test) {
    hp.haltAndClearStorage(() => {
        cy.task("otlpStart").then((server) => {
            Countly.init(Object.assign({ app_key: APP_KEY, url: server, test_mode: true, device_id: "otel-device", otel }, extra));
            test(server);
        });
    });
}

/**
 * Collects the warnings and errors the SDK logs
 * @returns {Object} lines, the messages so far, and option, the log_listener to give to init
 */
function watchLog() {
    const lines = [];
    return {
        lines,
        option: {
            log_listener: (message, level) => {
                if (level === "warning" || level === "error") {
                    lines.push(message);
                }
            }
        }
    };
}

module.exports = { APP_KEY, plainAttributes, recordsOf, requestsOf, startOtel, waitForRecords, waitForRequests, watchLog };
