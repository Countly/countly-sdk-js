// Starts the OpenTelemetry build on a test page with the server and the otel option of its query string, in the zone of
// the app on a page that has one.
(window.runInApp || function (fn) {
    fn();
})(function () {
    var given = new URLSearchParams(window.location.search);
    window.logLines = [];
    window.Countly.init({
        app_key: "OTEL_PAGE_APP_KEY",
        url: given.get("server"),
        device_id: "page-device",
        test_mode: true,
        otel: JSON.parse(given.get("otel")),
        log_listener: function (message, level) {
            if (level === "warning" || level === "error") {
                window.logLines.push(message);
            }
        }
    });
});
