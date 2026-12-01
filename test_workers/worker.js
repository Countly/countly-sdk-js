// Ported verbatim from countly-sdk-js test_workers/worker.js — the
// web_worker_requests.cy.js fixture. Served from the PROJECT ROOT (the
// specs construct `new Worker("../../test_workers/worker.js")` relative to
// the Cypress runner frame, which resolves to /test_workers/ at the file
// server root).
import Countly from "../dist/legacy/sdk.esm.js";

Countly.init({
    app_key: "YOUR_APP_KEY",
    url: "https://your.domain.count.ly",
    debug: true
});

onmessage = function (e) {
    console.log(`Worker: Message received from main script:[${JSON.stringify(e.data)}]`);
    const data = e.data.data; const type = e.data.type;
    if (type === "event") {
        Countly.add_event(data);
    } else if (type === "view") {
        Countly.track_pageview(data);
    } else if (type === "session") {
        if (data === "begin_session") {
            Countly.begin_session();
            return;
        }
        Countly.end_session(null, true);
    }
}
