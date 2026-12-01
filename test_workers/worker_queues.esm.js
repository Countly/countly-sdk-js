// MODERN-ESM counterpart of test_workers/worker_for_test.js — the web-worker
// fixture for tests/cypress-esm/e2e/web_worker_queues.cy.js.
//
// Runs the MODERN SDK inside a module Web Worker (proven feasible: the browser
// plugins guard DOM access, so views emits view:"web_worker" and sessions
// no-ops its DOM listeners). Served from the project root by the cypress file
// server, same as the legacy worker; imports the self-contained built bundles
// by relative path (a raw `new Worker` loads OUTSIDE cypress's spec bundler, so
// bare specifiers like 'countly-sdk-javascript/browser' would NOT resolve).
//
//   legacy (global shim)                 modern (createClient + plugins)
//   ----------------------------------   -------------------------------------
//   Countly.init({ test_mode:true })     createClient({ testMode:true, ... })
//   Countly.add_event(o)                 client.events.track(o)
//   Countly.begin_session()              client.sessions.begin()
//   Countly.end_session(null, true)      client.sessions.end()
//   Countly.track_pageview(name)         client.views.startAutoStoppedView(name)
//   Countly._internals.getLocalQueues()  client.snapshotQueues() -> { rq, eq }
//
// The worker maps snapshotQueues().rq (raw envelopes) to the flat legacy WIRE
// shape (same mapping commands.js applies) so the SPEC's check_session runs
// byte-for-byte the legacy assertions on the posted requestQ. eq is already the
// flat event-wire object the check_event/check_view_event commands expect.
import { createClient, metrics, sessions, events, views } from '../dist/entries/browser.esm.js';
import { memoryStorage, fakeTransport } from '../dist/testing/index.esm.js';

const APP_KEY = 'YOUR_APP_KEY';
const WIRE_STRING_FIELDS = ['events', 'user_details', 'crash', 'metrics', 'consent'];
function toWireShape(env) {
    const params = (env && env.payload && typeof env.payload === 'object') ? { ...env.payload } : {};
    for (const k of WIRE_STRING_FIELDS) {
        if (params[k] !== undefined && typeof params[k] !== 'string') params[k] = JSON.stringify(params[k]);
    }
    if (params.app_key === undefined) params.app_key = APP_KEY;
    return params;
}

const client = createClient({
    appKey: APP_KEY,
    url: 'https://your.domain.count.ly',
    appVersion: '0.0',               // == legacy metrics._app_version default
    testMode: true,                  // hold the request queue (inspectable, no drain)
    disableHeartbeatEventFold: true, // hold the event buffer (no fold into requests)
    storage: memoryStorage(),        // no localStorage in a worker
    transport: fakeTransport(),      // no network needed; queue is held anyway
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
        const q = client.snapshotQueues();
        postMessage({ requestQ: q.rq.map(toWireShape), eventQ: q.eq });
    }
};
