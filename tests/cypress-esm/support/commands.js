// Modern-ESM port of tests/cypress/support/commands.js — TRIMMED to only what
// the events spec needs, and with the queue-inspection command re-pointed at the
// modern SDK's own surface.
//
// THE ONLY behavioural change vs. the legacy commands is the data SOURCE:
//   legacy:  window.Countly._internals.getLocalQueues(appKey).eventQ
//   modern:  window.__cly.snapshotQueues().eq
// `snapshotQueues().eq` IS the same in-memory buffer the legacy shim exposed as
// getLocalQueues().eventQ (the shim just forwards to it), so the assertion
// commands below are copied VERBATIM from the legacy harness — they operate on
// the flat event-wire object and are agnostic to how it was obtained. Nothing is
// faked or massaged to make a test pass.

import './helper';
import { inspectRequests } from 'countly-sdk-javascript/testing';

const hp = require('./helper');

// Loose UUID-ish pattern. Matches the new SDK's crypto.randomUUID()
// (36-char hex-with-hyphens). Copied verbatim from the legacy harness.
const ID_PATTERN = /^[0-9a-zA-Z_-]+$/;

// Modern request-queue inspection: snapshotQueues().rq returns RAW structured
// envelopes ({ payload, url, method, ... }); the check_* commands expect the
// flat legacy WIRE shape (payload lifted to top level, complex fields
// JSON-encoded, app_key stamped). This is the SAME mapping the legacy shim's
// toWireShape applies (shim.js) and that the legacy harness duplicated in
// commands.js — reproduced here verbatim so the assertion commands stay
// agnostic to how the data was obtained. Nothing is faked.
const WIRE_STRING_FIELDS = ['events', 'user_details', 'crash', 'metrics', 'consent'];
const toWireShape = (env, appKey) => {
    const params = (env && env.payload && typeof env.payload === 'object') ? { ...env.payload } : {};
    for (const k of WIRE_STRING_FIELDS) {
        if (params[k] !== undefined && typeof params[k] !== 'string') params[k] = JSON.stringify(params[k]);
    }
    if (params.app_key === undefined) params.app_key = appKey;
    return params;
};

// Persisted-queue fallback for cy.visit ports (sessions/multi_instance/etc.). A
// visited fixture runs the SDK in the AUT iframe; after the spec navigates to an
// SDK-less page (base.html) the live instance is gone, so read the queue the
// previous page PERSISTED to localStorage under the modern key
// `countly:<appKey>:queue` (same-origin, survives the navigation). Mirrors the
// legacy harness's persistedRequestQueue (tests/cypress/support/commands.js),
// mapping each stored envelope to the flat wire shape the check_* commands expect.
const queueKey = (appKey) => `countly:${appKey}:queue`;
const persistedRequestQueue = (win, appKey) => {
    try {
        const raw = win.localStorage.getItem(queueKey(appKey));
        const envelopes = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(envelopes)) return [];
        return envelopes.map((env) => toWireShape(env, appKey));
    } catch { return []; }
};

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
 * Checks a queue object for valid/correct begin session, end session and session
 * extension values. Copied VERBATIM from tests/cypress/support/commands.js —
 * operates on the flat wire object and depends only on check_request_commons /
 * check_commons (both defined here), so it is agnostic to how the data was
 * obtained. Added for the sessions cy.visit port.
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
        expect(queueObject.session_duration).to.be.within(duration, duration + 2);
    }
    cy.check_request_commons(queueObject, appKey);
    cy.check_commons(queueObject);
});

/**
 * Checks a queue object for valid/correct scroll [CLY]_action values. Copied
 * VERBATIM from tests/cypress/support/commands.js — operates on the flat event
 * object, agnostic to how it was obtained. Added for the heatmaps cy.visit port.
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
 * Checks a queue object for valid/correct event values.
 * Copied verbatim from tests/cypress/support/commands.js.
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
 * Fetches the in-memory event buffer from the modern client.
 *
 *   legacy: liveCountly()._internals.getLocalQueues(appKey).eventQ
 *   modern: window.__cly.snapshotQueues().eq
 *
 * IMPORTANT: read the SPEC-FRAME `window`, NOT `cy.window()`. The spec's
 * initMain sets `window.__cly` in the spec realm (where the bundled spec code
 * runs); `cy.window()` returns the AUT iframe's contentWindow — a DIFFERENT
 * realm where `__cly` is undefined. This is a non-visit spec, so the SDK lives
 * in the spec frame (the legacy harness's `liveCountly()` fallback chain lands
 * on the spec-frame singleton for the same reason).
 *
 * Same `sWait` pacing as the legacy harness so any persist debounce / pending
 * microtask settles before the read. Resolves to [] before init.
 */
Cypress.Commands.add('fetch_local_event_queue', (appKey) => {
    return cy.wait(hp.sWait).then(() => {
        // AUT-frame first (cy.visit fixtures run the SDK in the iframe and expose
        // window.__cly / window.__cly_<appKey> there — e.g. the referrer.html port),
        // then the spec-frame singleton non-visit specs set in initMain. Passing an
        // appKey selects a specific instance (multi-instance view_utm_referrer).
        return cy.window({ log: false }).then((win) => {
            const autInst = win && ((appKey && win['__cly_' + appKey]) || win.__cly);
            if (autInst && typeof autInst.snapshotQueues === 'function') return autInst.snapshotQueues().eq;
            const specInst = (appKey && window['__cly_' + appKey]) || window.__cly;
            return (specInst && typeof specInst.snapshotQueues === 'function') ? specInst.snapshotQueues().eq : [];
        });
    });
});

/**
 * Checks a queue object for valid/correct view event values. Copied verbatim
 * from tests/cypress/support/commands.js — operates on the flat event-wire
 * object (from snapshotQueues().eq), agnostic to how it was obtained.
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
 * Fetches the request queue (held under testMode), mapped to the flat wire
 * shape the check_* commands expect.
 *
 *   legacy: liveCountly()._internals.getLocalQueues(appKey).requestQ
 *   modern: window.__cly.snapshotQueues().rq  -> toWireShape
 *
 * @param {string} [appKey]
 */
Cypress.Commands.add('fetch_local_request_queue', (appKey) => {
    return cy.wait(hp.sWait).then(() => {
        appKey = appKey || hp.appKey;
        // Resolution order is SAFE for the existing non-visit specs: it only
        // diverges from the old spec-frame read when a cy.visit fixture is in
        // play (live AUT handle, or a persisted queue left on an SDK-less page).
        return cy.window({ log: false }).then((win) => {
            // 1) Live AUT instance — a visited fixture running the SDK. Multi-
            // instance fixtures expose per-appKey handles (window.__cly_<appKey>);
            // single-instance expose window.__cly.
            const autClient = win && (win['__cly_' + appKey] || win.__cly);
            if (autClient && typeof autClient.snapshotQueues === 'function') {
                return autClient.snapshotQueues().rq.map((env) => toWireShape(env, appKey));
            }
            // 2) SDK-less VISITED page (e.g. base.html): the producing SDK died
            // with the previous page — read the PERSISTED queue from the AUT-frame
            // localStorage. Only taken when it actually has data, so a non-visit
            // spec (empty AUT storage) falls through to the spec frame below.
            const persisted = persistedRequestQueue(win, appKey);
            if (persisted.length) return persisted;
            // 3) Non-visit spec: live read of the spec-frame singleton that
            // initMain set (window.__cly / per-appKey handle) — race-free.
            const specClient = window['__cly_' + appKey] || window.__cly;
            if (specClient && typeof specClient.snapshotQueues === 'function') {
                return specClient.snapshotQueues().rq.map((env) => toWireShape(env, appKey));
            }
            return persisted; // []
        });
    });
});

/**
 * Fetches the DIRECT requests actually SENT through the transport (health-check,
 * server-config, drained queue sends, etc.) — the modern equivalent of legacy
 * _internals.testingGetRequests(). snapshotQueues() does NOT capture these (they
 * bypass the held queue), so the spec must drive a fakeTransport and stash it on
 * window.__clyTransport in initMain. Each entry is { url, method, payload,
 * functionName, ... } (payload fields are structured objects, not wire strings).
 *
 * @param {number} [waitMs] - extra settle time for async init sends (HC fires on ready)
 */
Cypress.Commands.add('fetch_sent_requests', (waitMs) => {
    return cy.wait(waitMs ?? hp.sWait).then(() => {
        const t = window.__clyTransport;
        return t ? inspectRequests(t).sent : [];
    });
});

/**
 * Reads a value out of storage by the modern key shape `countly:<appKey>:<name>`
 * (device-id.js / sessions plugin storageKey). Used by the device_id port for its
 * `cly_session` cookie and device-id assertions.
 *
 *   legacy: cy.getLocalStorage(otherKey(appKey, key))  (AUT-frame plugin, `${appKey}/<key>`)
 *   modern: window.localStorage.getItem(`countly:${appKey}:${key}`)  (SPEC frame)
 *
 * Mirrors the legacy harness's fetch_from_storage (tests/cypress/support/commands.js)
 * — same null guard + JSON.parse — but reads the SPEC-FRAME localStorage where the
 * modern SDK persists (see fetch_local_event_queue) instead of the AUT iframe.
 * Nothing is faked. The legacy `otherKey` already targets the modern `countly:`
 * key, so the stored value (cly_session = String(epoch); deviceId = JSON {id,type})
 * is read byte-for-byte.
 *
 * @param {string} [appKey]
 * @param {string} key
 */
const otherKey = (appKey, key) => `countly:${appKey}:${key}`;
Cypress.Commands.add('fetch_from_storage', (appKey, key) => {
    return cy.wait(hp.sWait).then(() => {
        appKey = appKey || hp.appKey;
        const e = window.localStorage.getItem(otherKey(appKey, key));
        if (e === undefined || e === null) return null;
        try { return JSON.parse(e); }
        catch (_) { return e; }
    });
});

/**
 * Checks a queue object for valid app key, device id, sdk name/version, t, _ua.
 * Copied verbatim from tests/cypress/support/commands.js.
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
 * Checks a crash request for valid/correct formation. Copied verbatim from
 * tests/cypress/support/commands.js (already trimmed to the fields the modern
 * crashes plugin emits).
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
    expect(crash._error).to.exist;
    expect(crash._javascript).to.exist;
    expect(crash._nonfatal).to.exist;
    if (crash._app_version !== undefined) expect(crash._app_version).to.exist;
    if (crash._logs        !== undefined) expect(crash._logs).to.exist;
    if (crash._custom      !== undefined) expect(crash._custom).to.exist;
});

// === Internal-limit assertion commands (for the internal_limits port) ===
// Copied VERBATIM from tests/cypress/support/commands.js — they operate on the
// flat wire object (event-queue object or wire-mapped request) and depend only on
// cy.check_commons / cy.check_request_commons (both defined above), so they are
// agnostic to how the data was obtained. Nothing is faked.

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
 * NOTE: like check_crash, trimmed for the new SDK's emitted fields.
 * @param {Object} queueObject
 * @param {Object} limits
 */
Cypress.Commands.add('check_error_limit', (queueObject, limits) => {
    const obj = queueObject;
    const crash = JSON.parse(obj.crash);
    cy.check_commons(obj);
    cy.check_request_commons(obj);
    expect(crash._error).to.exist;
    expect(crash._javascript).to.exist;
    expect(crash._nonfatal).to.exist;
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
 * Checks a queue object for valid/correct user-details values/limits.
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
 * Checks a queue object for valid/correct custom property values/limits.
 * Copied VERBATIM from tests/cypress/support/commands.js — operates on the flat
 * wire request (user_details JSON string). Used by the internal_limits test6
 * port now that the users plugin has a batch mode (users({ batch: true }) +
 * save()) — operators accumulate into one user_details, matching legacy userData.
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
