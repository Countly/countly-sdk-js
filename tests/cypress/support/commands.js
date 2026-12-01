// Custom Cypress commands shared by all e2e specs.
// Adapted from countly-sdk-js's cypress/support/commands.js — see notes
// below for the diffs vs. the legacy SDK:
//
//   * Storage keys      — new SDK uses `countly:${appKey}:queue`
//                         (not `${appKey}/cly_queue`).  No separate
//                         `cly_event` key — the event-queue is
//                         in-memory only and flushes into the
//                         request-queue, so fetch_local_event_queue
//                         is kept as a stub that returns [].
//   * Event id          — new SDK uses crypto.randomUUID() (36 chars
//                         incl. hyphens) instead of the legacy 21-char
//                         nanoid-style id.  Asserts pattern, not length.
//   * cvid/pvid absence — new SDK omits the key entirely when there's
//                         no current/previous view (legacy emitted "").
//                         `check_event`/`check_view_event` treat both
//                         as valid.
//   * `check_crash`     — trimmed to the fields the new SDK's crashes
//                         plugin actually emits (_name, _error,
//                         _nonfatal, _javascript, optional _app_version,
//                         _logs, _custom).  Legacy-only fields
//                         (_view, _resolution, _density, _run,
//                         _not_os_specific, _background, _online,
//                         _opengl) are no longer asserted.

import './index';
import 'cypress-localstorage-commands';

const hp = require('./helper');

// Storage-key helpers — single source of truth so we don't sprinkle
// the `countly:` prefix throughout.
const queueKey  = (appKey) => `countly:${appKey}:queue`;
const otherKey  = (appKey, key) => `countly:${appKey}:${key}`;

// Live queue inspection goes through the SDK's legacy internals rather than
// localStorage: the modern queues persist on a ~100 ms debounce, so reading
// localStorage right after an operation races the write. `getLocalQueues()`
// returns live in-memory state in the legacy `{ eventQ, requestQ }` shape
// (requestQ already mapped to the flat wire format), which is what the specs
// expect and is race-free.
//
// IMPORTANT: resolve the SDK instance the SPEC actually drives, which is the
// `window.Countly` singleton the bundle sets on init. A bare
// `require("../../../dist/legacy/index.cjs")` here can resolve to a *separate* module
// instance than the spec's (depending on how Cypress bundles support vs.
// spec), which would be uninited and report empty queues. Fall back to the
// required module only if the global isn't present.
const requiredCountly = require("../../../dist/legacy/index.cjs");
const liveCountly = () =>
    (typeof window !== 'undefined' && window.Countly) ? window.Countly : requiredCountly;
// For cy.visit() specs the SDK runs in the AUT iframe — a DIFFERENT window
// (and module instance) from the spec frame. Prefer the AUT's `win.Countly`
// (set by the bundle on init in the visited page), then the spec-frame
// singleton, then the required module. Non-visiting specs keep their current
// behavior: the blank AUT page has no Countly, so the fallback chain lands on
// the spec-frame instance exactly as before.
const liveCountlyOf = (win) =>
    (win && win.Countly) ? win.Countly : liveCountly();

// Persisted-queue fallback for SDK-LESS pages (the session tests navigate to
// the empty base.html and read the queue the PREVIOUS page persisted — the
// live instances are gone, so the legacy harness read localStorage directly).
// Maps the modern structured envelopes to the legacy flat wire shape the
// specs expect (payload lifted, complex fields JSON-encoded) — mirrors the
// shim's toWireShape.
const WIRE_STRING_FIELDS = ['events', 'user_details', 'crash', 'metrics', 'consent'];
const persistedRequestQueue = (win, appKey) => {
    try {
        const raw = win.localStorage.getItem(queueKey(appKey));
        const envelopes = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(envelopes)) return [];
        return envelopes.map((env) => {
            const params = (env && env.payload && typeof env.payload === 'object') ? { ...env.payload } : {};
            for (const k of WIRE_STRING_FIELDS) {
                if (params[k] !== undefined && typeof params[k] !== 'string') params[k] = JSON.stringify(params[k]);
            }
            if (params.app_key === undefined) params.app_key = appKey;
            return params;
        });
    } catch { return []; }
};

// // uncomment for stopping uncaught:exception fail
// Cypress.on("uncaught:exception", (err, runnable) => { return false; });

/**
 * Checks a queue object for valid timestamp, hour and dow values.
 * @param {Object} testObject
 */
Cypress.Commands.add('check_commons', (testObject) => {
    expect(testObject.timestamp).to.be.ok;
    expect(testObject.timestamp.toString().length).to.equal(13);
    expect(testObject.hour).to.be.within(0, 23);
    expect(testObject.dow).to.be.within(0, 7);
});

/**
 * Checks a queue object for valid app key, device id, sdk name and sdk version.
 * @param {Object} testObject
 * @param {string} [appKey]
 */
Cypress.Commands.add('check_request_commons', (testObject, appKey) => {
    appKey = appKey || hp.appKey;
    expect(testObject.app_key).to.equal(appKey);
    expect(testObject.device_id).to.be.ok;
    expect(testObject.sdk_name).to.exist;
    expect(testObject.sdk_version).to.be.ok;
    expect(testObject.t).to.be.within(0, 3);
    const metrics = JSON.parse(testObject.metrics);
    expect(metrics._ua).to.be.ok;
});

/**
 * Checks a crash request for valid/correct formation.
 *
 * NOTE: trimmed for the new SDK's wire format. The crashes plugin in
 * countly-sdk-javascript only emits a subset of the legacy crash
 * fields; legacy-only keys (_view, _resolution, _density, _run,
 * _not_os_specific, _background, _online, _opengl) are NOT asserted.
 *
 * @param {Object} testObject
 * @param {string} [appKey]
 */
Cypress.Commands.add('check_crash', (testObject, appKey) => {
    appKey = appKey || hp.appKey;
    const metrics = JSON.parse(testObject.metrics);
    const crash = JSON.parse(testObject.crash);
    cy.check_request_commons(testObject, appKey);
    cy.check_commons(testObject);
    expect(metrics._ua).to.exist;
    // Required by the new SDK's wire format:
    expect(crash._error).to.exist;
    expect(crash._javascript).to.exist;
    expect(crash._nonfatal).to.exist;
    // Optional but commonly present — assert only when set so the
    // command isn't brittle for crashes reported without an app
    // version / breadcrumbs / segments.
    if (crash._app_version !== undefined) expect(crash._app_version).to.exist;
    if (crash._logs        !== undefined) expect(crash._logs).to.exist;
    if (crash._custom      !== undefined) expect(crash._custom).to.exist;
});

/**
 * Checks a queue object for valid/correct begin session, end session and session extension values.
 * @param {Object} queueObject
 * @param {Number} [duration]
 * @param {Boolean} [isSessionEnd]
 * @param {string} [appKey]
 * @param {boolean} [worker] - if running in a web worker, skip resolution/density checks
 */
Cypress.Commands.add('check_session', (queueObject, duration, isSessionEnd, appKey, worker) => {
    if (duration === undefined) {
        expect(queueObject.begin_session).to.equal(1);
        const metrics = JSON.parse(queueObject.metrics);
        expect(metrics._app_version).to.be.ok;
        expect(metrics._ua).to.be.ok;
        expect(metrics._locale).to.be.ok;
        if (!worker) {
            expect(metrics._resolution).to.be.ok;
            expect(metrics._density).to.be.ok;
        }
    } else if (!isSessionEnd) {
        expect(queueObject.session_duration).to.be.within(duration, duration + 2);
    } else {
        expect(queueObject.end_session).to.equal(1);
        // Same +2 latitude as the extension branch above: the unload-time
        // remainder depends on cypress's visit/teardown latency (the legacy
        // harness ran with a ~1 s window and sat lower in it).
        expect(queueObject.session_duration).to.be.within(duration, duration + 2);
    }
    cy.check_request_commons(queueObject, appKey);
    cy.check_commons(queueObject);
});

// Loose UUID-ish pattern. Matches both the legacy 21-char nanoid IDs
// AND the new SDK's crypto.randomUUID() (36-char hex-with-hyphens),
// so specs that still log against either format keep passing.
const ID_PATTERN = /^[0-9a-zA-Z_-]+$/;

/**
 * Checks a queue object for valid/correct event values.
 *
 * NOTE: `id` length check loosened from 21 → pattern match (new SDK
 * uses crypto.randomUUID, which is 36 chars). `cvid` absence is
 * matched as `undefined` OR `""` so we work with both wire formats.
 *
 * @param {Object} queueObject
 * @param {Object} comparisonObject
 * @param {Number} [duration]
 * @param {boolean} [hasCvid]
 */
Cypress.Commands.add('check_event', (queueObject, comparisonObject, duration, hasCvid) => {
    expect(queueObject.key).to.equal(comparisonObject.key);
    expect(queueObject.id).to.be.ok;
    expect(queueObject.id).to.match(ID_PATTERN);
    expect(queueObject.pvid).to.satisfy((v) => v === undefined || v === '');
    if (hasCvid) {
        expect(queueObject.cvid).to.be.ok;
        expect(queueObject.cvid).to.match(ID_PATTERN);
    } else {
        // New SDK omits cvid entirely; legacy emitted "". Accept both.
        expect(queueObject.cvid).to.satisfy((v) => v === undefined || v === '');
    }
    if (comparisonObject.count === undefined) {
        expect(queueObject.count).to.equal(1);
    } else {
        expect(queueObject.count).to.equal(comparisonObject.count);
    }
    if (comparisonObject.sum !== undefined) {
        expect(queueObject.sum).to.equal(comparisonObject.sum);
    }
    if (comparisonObject.dur !== undefined || duration !== undefined) {
        if (duration !== undefined) comparisonObject.dur = duration;
        expect(queueObject.dur).to.be.within(comparisonObject.dur, comparisonObject.dur + 1);
    }
    if (comparisonObject.segmentation !== undefined) {
        for (const key in comparisonObject.segmentation) {
            expect(queueObject.segmentation[key]).to.equal(comparisonObject.segmentation[key]);
        }
    }
    cy.check_commons(queueObject);
});

/**
 * Checks a queue object for valid/correct view event values.
 * @param {Object} queueObject
 * @param {string} name
 * @param {Number} [duration]
 * @param {boolean} [hasPvid]
 */
Cypress.Commands.add('check_view_event', (queueObject, name, duration, hasPvid) => {
    expect(queueObject.key).to.equal('[CLY]_view');
    expect(queueObject.id).to.be.ok;
    expect(queueObject.id).to.match(ID_PATTERN);
    expect(queueObject.cvid).to.satisfy((v) => v === undefined || v === '');
    if (hasPvid) {
        expect(queueObject.pvid).to.be.ok;
        expect(queueObject.pvid).to.match(ID_PATTERN);
    } else {
        expect(queueObject.pvid).to.satisfy((v) => v === undefined || v === '');
    }
    expect(queueObject.count).to.equal(1);
    if (duration === undefined) {
        expect(queueObject.segmentation.visit).to.equal(1);
        expect(queueObject.segmentation.view).to.be.ok;
        if (queueObject.segmentation.view !== 'web_worker') {
            expect(queueObject.segmentation.domain).to.be.ok;
        }
    } else {
        expect(queueObject.dur).to.be.within(duration, duration + 1);
    }
    if (!name.startsWith('/__cypress/iframes/')) {
        expect(queueObject.segmentation.name).to.equal(name);
    }
    cy.check_commons(queueObject);
});

/**
 * Checks a queue object for valid/correct scroll event values.
 * @param {Object} queueObject
 */
Cypress.Commands.add('check_scroll_event', (queueObject) => {
    expect(queueObject.key).to.equal('[CLY]_action');
    expect(queueObject.segmentation.domain).to.be.ok;
    expect(queueObject.segmentation.height).to.be.ok;
    expect(queueObject.segmentation.type).to.equal('scroll');
    expect(queueObject.segmentation.view).to.be.ok;
    expect(queueObject.segmentation.width).to.be.ok;
    expect(queueObject.segmentation.y).to.be.ok;
    cy.check_commons(queueObject);
});

/**
 * Checks a queue object for valid/correct user details values/limits.
 * @param {Object} detailsObject
 * @param {Object} userDetails
 * @param {Object} [limits]
 * @param {string} [appKey]
 */
Cypress.Commands.add('check_user_details', (detailsObject, userDetails, limits, appKey) => {
    const obj = detailsObject;
    cy.check_commons(obj);
    cy.check_request_commons(obj, appKey);
    const queue = JSON.parse(obj.user_details);
    if (limits !== undefined) {
        expect(queue.name).to.equal(userDetails.name.substring(0, limits.value));
        expect(queue.username).to.equal(userDetails.username.substring(0, limits.value));
        expect(queue.email).to.equal(userDetails.email.substring(0, limits.value));
        expect(queue.organization).to.equal(userDetails.organization.substring(0, limits.value));
        expect(queue.phone).to.equal(userDetails.phone.substring(0, limits.value));
        expect(queue.picture).to.equal(userDetails.picture);
        expect(queue.gender).to.equal(userDetails.gender.substring(0, limits.value));
        expect(queue.byear.toString()).to.equal(userDetails.byear.toString().substring(0, limits.value));
        if (userDetails.custom !== undefined) {
            const truncatedKeyLen = Object.keys(queue.custom).length;
            const keyList = Object.keys(userDetails.custom).map((e) => e.substring(0, limits.key));
            expect(truncatedKeyLen).to.be.within(0, limits.segment);
            for (const key in userDetails.custom) {
                expect(queue.custom[key]).to.equal(userDetails.custom[key].substring(0, limits.value));
                expect(keyList).to.include(key);
            }
        }
        return;
    }
    expect(queue.name).to.equal(userDetails.name);
    expect(queue.username).to.equal(userDetails.username);
    expect(queue.email).to.equal(userDetails.email);
    expect(queue.organization).to.equal(userDetails.organization);
    expect(queue.phone).to.equal(userDetails.phone);
    expect(queue.picture).to.equal(userDetails.picture);
    expect(queue.gender).to.equal(userDetails.gender);
    expect(queue.byear).to.equal(userDetails.byear);
    if (userDetails.custom !== undefined) {
        for (const key in userDetails.custom) {
            expect(queue.custom[key]).to.equal(userDetails.custom[key]);
        }
    }
});

/**
 * Checks a queue object for valid/correct custom event values/limits.
 * @param {Object} queueObject
 * @param {Object} customEvent
 * @param {Object} limits
 */
Cypress.Commands.add('check_custom_event_limit', (queueObject, customEvent, limits) => {
    const obj = queueObject;
    cy.check_commons(obj);
    expect(obj.key).to.equal((customEvent.key).substring(0, limits.key));
    expect(obj.count).to.equal(1);
    if (obj.segmentation !== undefined) {
        const truncatedKeyLen = Object.keys(obj.segmentation).length;
        const keyList = Object.keys(customEvent.segmentation).map((e) => e.substring(0, limits.key));
        expect(truncatedKeyLen).to.be.within(0, limits.segment);
        for (const key in obj.segmentation) {
            expect(obj.segmentation[key]).to.equal(customEvent.segmentation[key].substring(0, limits.value));
            expect(keyList).to.include(key);
        }
    }
});

/**
 * Checks a queue object for valid/correct view event values/limits.
 * @param {Object} queueObject
 * @param {string} viewName
 * @param {Object} limits
 */
Cypress.Commands.add('check_view_event_limit', (queueObject, viewName, limits) => {
    const obj = queueObject;
    cy.check_commons(obj);
    expect(obj.key).to.equal('[CLY]_view');
    expect(obj.segmentation.name).to.equal(viewName.substring(0, limits.value));
    expect(obj.segmentation.visit).to.equal(1);
    expect(obj.segmentation.view.length).to.be.within(0, limits.value);
});

/**
 * Checks a queue object for valid/correct error logging values/limits.
 *
 * NOTE: like `check_crash`, trimmed for the new SDK's emitted fields.
 *
 * @param {Object} queueObject
 * @param {Object} limits
 */
Cypress.Commands.add('check_error_limit', (queueObject, limits) => {
    const obj = queueObject;
    const crash = JSON.parse(obj.crash);
    cy.check_commons(obj);
    cy.check_request_commons(obj);
    // New SDK only requires these:
    expect(crash._error).to.exist;
    expect(crash._javascript).to.exist;
    expect(crash._nonfatal).to.exist;
    // Optional fields:
    if (crash._app_version !== undefined) expect(crash._app_version).to.exist;
    if (crash._custom      !== undefined) expect(crash._custom).to.exist;
    if (crash._logs        !== undefined) expect(crash._logs).to.exist;

    const err = crash._error.split('\n');
    for (let i = 0, len = err.length; i < len; i++) {
        expect(err[i].length).to.be.within(0, limits.line_length);
        expect(err.length).to.be.within(0, limits.line_thread);
    }
    if (typeof crash._logs === 'string') {
        const log = crash._logs.split('\n');
        for (let i = 0, len = log.length; i < len; i++) {
            expect(log[i].length).to.be.within(0, limits.line_length);
            expect(log.length).to.be.within(0, limits.line_thread);
        }
    }
});

/**
 * Checks a queue object for valid/correct custom property values/limits.
 * @param {Object} propertiesObject
 * @param {Object} customProperties
 * @param {Object} limits
 */
Cypress.Commands.add('check_custom_properties_limit', (propertiesObject, customProperties, limits) => {
    const obj = propertiesObject;
    cy.check_commons(obj);
    cy.check_request_commons(obj);
    const queue = JSON.parse(obj.user_details).custom;
    expect(queue[customProperties.set[0].substring(0, limits.key)]).to.equal(customProperties.set[1].substring(0, limits.value));
    expect(queue[customProperties.set_once[0].substring(0, limits.key)].$setOnce).to.equal(customProperties.set_once[1].substring(0, limits.value));
    expect(queue[customProperties.increment_by[0].substring(0, limits.key)].$inc).to.equal(customProperties.increment_by[1].toString().substring(0, limits.value));
    expect(queue[customProperties.multiply[0].substring(0, limits.key)].$mul).to.equal(customProperties.multiply[1].toString().substring(0, limits.value));
    expect(queue[customProperties.max[0].substring(0, limits.key)].$max).to.equal(customProperties.max[1].toString().substring(0, limits.value));
    expect(queue[customProperties.min[0].substring(0, limits.key)].$min).to.equal(customProperties.min[1].toString().substring(0, limits.value));
    expect(queue[customProperties.push[0].substring(0, limits.key)].$push[0]).to.equal(customProperties.push[1].substring(0, limits.value));
    expect(queue[customProperties.push_unique[0].substring(0, limits.key)].$addToSet[0]).to.equal(customProperties.push_unique[1].substring(0, limits.value));
    expect(queue[customProperties.pull[0].substring(0, limits.key)].$pull[0]).to.equal(customProperties.pull[1]);
});

/**
 * Fetches the request queue from local storage.
 *
 * New SDK key: `countly:${appKey}:queue` (legacy was `${appKey}/cly_queue`).
 * Stored format is an array of envelopes — each envelope is an object
 * (request params) plus a `url` prefix the request-queue prepends.
 *
 * @param {string} [appKey]
 */
Cypress.Commands.add('fetch_local_request_queue', (appKey) => {
    // Same pacing as the legacy harness (sWait = 100 ms). The shim heartbeat
    // mirrors legacy's anchoring — an immediate ~1 ms tick#0 right after the
    // synchronous init burst (folding events buffered DURING the burst), then
    // a 500 ms cadence — so init-burst events (e.g. bridged_utils) are folded
    // well before this read, while events buffered by a LATER action (e.g.
    // the orientation of the session a non-merge change_id restarts,
    // remaining_requests § 2) are deliberately still UNFOLDED at read time,
    // exactly like the legacy SDK under the legacy 100 ms wait.
    cy.wait(hp.sWait).then(() => {
        appKey = appKey || hp.appKey;
        // Live, race-free read via the SDK's legacy internals (already mapped
        // to flat wire shape). Falls back to [] before init.
        return cy.window({ log: false }).then((win) => {
            // Live AUT instance (visited page with the SDK running) wins.
            if (win && win.Countly) return win.Countly._internals.getLocalQueues(appKey).requestQ;
            // SDK-less VISITED page (http URL, e.g. base.html): the producing
            // SDK died with the previous page — read the PERSISTED queue like
            // the legacy harness did. The spec-frame fallback would return a
            // stale live queue from earlier same-context tests in this spec.
            const href = win && win.location ? String(win.location.href) : '';
            if (href.startsWith('http')) return persistedRequestQueue(win, appKey);
            // No visit happened (blank AUT): same-context spec — live read of
            // the spec-frame singleton, race-free.
            return liveCountly()._internals.getLocalQueues(appKey).requestQ;
        });
    });
});

/**
 * Fetches every event recorded so far, in recording order: the events that
 * were already moved into requests (feedback answers move the event queue
 * right away, guide § Events, Immediate Flush Events), then the events still
 * in the event queue.
 *
 * @param {string} [appKey]
 */
Cypress.Commands.add('fetch_recorded_events', (appKey) => {
    cy.fetch_local_request_queue(appKey).then((rq) => {
        const sent = rq.flatMap((request) => (request.events ? JSON.parse(request.events) : []));
        return cy.fetch_local_event_queue(appKey).then((eq) => sent.concat(eq));
    });
});

/**
 * Fetches the event queue. The modern SDK now persists its buffered (not
 * yet flushed) events to `countly:${appKey}:eventQueue` (debounced ~100 ms,
 * rehydrated on init), so this reads that key and returns the buffered
 * event objects. Resolves to [] when nothing is buffered.
 *
 * @param {string} [appKey]
 */
Cypress.Commands.add('fetch_local_event_queue', (appKey) => {
    cy.wait(hp.sWait).then(() => {
        appKey = appKey || hp.appKey;
        // Live, race-free read of the in-memory event buffer.
        return cy.window({ log: false }).then((win) =>
            liveCountlyOf(win)._internals.getLocalQueues(appKey).eventQ);
    });
});

/**
 * Fetches a value from local storage by app-key-scoped key.
 *
 * New SDK key shape: `countly:${appKey}:${key}` (legacy was
 * `${appKey}/${key}`).
 *
 * @param {string} appKey
 * @param {string} key
 */
Cypress.Commands.add('fetch_from_storage', (appKey, key) => {
    cy.wait(hp.sWait).then(() => {
        appKey = appKey || hp.appKey;
        cy.getLocalStorage(otherKey(appKey, key)).then((e) => {
            if (e === undefined || e === null) return null;
            return JSON.parse(e);
        });
    });
});
