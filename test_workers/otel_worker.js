// Runs the OpenTelemetry build in a web worker. Its first message has the server's URL and the URL of a request to make;
// it answers once the telemetry of both is sent.
importScripts("../dist/countly_otel_umd.js");

onmessage = function (e) {
    Countly.init({
        app_key: "OTEL_WORKER_APP_KEY",
        url: e.data.server,
        device_id: "worker-device",
        test_mode: true,
        otel: { autoInstrument: true, resourceAttributes: { "service.name": "worker" } }
    });
    Countly.otel.startSpan("in the worker").end();
    Countly.otel.emitLog("from the worker");
    fetch(e.data.request).then(function (response) {
        return response.text();
    }).then(function () {
        return Countly.otel.flush();
    }).then(function () {
        postMessage({ active: Countly.otel.isActive() });
    });
};
