// MODERN-ESM counterpart of test_workers/worker.js — the web-worker fixture for
// tests/cypress-esm/e2e/web_worker_requests.cy.js.
//
// Same modern SDK-in-a-worker approach as worker_queues.esm.js, but this fixture
// verifies the requests the SDK actually SENDS. The legacy spec caught them with
// cy.intercept over the real network; the ESM harness has no network, so the
// worker drives a DRAINING fakeTransport (alwaysOk -> queue drains, health-check
// fires) and, on `get`, marshals the captured sent requests back over
// postMessage. The spec asserts the SAME per-request params on those captured
// payloads (begin_session/end_session metrics, hc field types, the folded events
// request with a view:"web_worker" + the custom event).
import { createClient, metrics, sessions, events, views } from '../dist/entries/browser.esm.js';
import { memoryStorage, fakeTransport, inspectRequests } from '../dist/testing/index.esm.js';

const APP_KEY = 'YOUR_APP_KEY';
const transport = fakeTransport({ alwaysOk: true });
const client = createClient({
    appKey: APP_KEY,
    url: 'https://your.domain.count.ly',
    appVersion: '0.0',       // == legacy metrics._app_version default
    storage: memoryStorage(), // no localStorage in a worker
    transport,                // DRAINING: no testMode -> requests actually send
    botDetection: false,
}).use(metrics()).use(sessions()).use(events()).use(views());

onmessage = function (e) {
    const data = e.data.data; const type = e.data.type;
    if (type === 'event') {
        client.events.track(data);
    } else if (type === 'view') {
        client.views.startAutoStoppedView(data);
    } else if (type === 'session') {
        if (data === 'begin_session') {
            client.sessions.begin();
            return;
        }
        client.sessions.end();
    } else if (type === 'get') {
        // Give the async drain + health-check time to flush before capturing.
        setTimeout(function () {
            postMessage({ sent: inspectRequests(transport).sent });
        }, 1200);
    }
};
