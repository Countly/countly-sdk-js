// Modern-ESM port of tests/cypress/support/helper.js.
//
// The legacy helper held a module-level `Countly` global and reset it via
// Countly.halt() + clearAllLocalStorage(). The modern SDK has no global: each
// spec creates its own createClient() instance and stashes it on window.__cly
// (see the spec's initMain). So haltAndClearStorage halts whatever instance the
// previous test left on window, then clears storage — semantically identical to
// the legacy reset, just pointed at the modern client.

const appKey = "TEST_APP_KEY";
const sWait = 100;

/**
 * Resets the modern SDK between tests: halt the previous client (stops its
 * heartbeat), drop the window handle, clear storage, then run the test body.
 * @param {Function} callback - creates the client and runs the assertions
 */
function haltAndClearStorage(callback) {
    // Spec-frame window (where initMain stashed the client AND where the SDK's
    // localStorage adapter writes) — NOT cy.window() (the AUT iframe realm).
    if (typeof window !== 'undefined') {
        if (window.__cly && typeof window.__cly.halt === 'function') {
            window.__cly.halt();
        }
        window.__cly = undefined;
        // The SDK persists to spec-frame localStorage; clear it directly so the
        // next test's client rehydrates from empty. cy.clearAllLocalStorage
        // targets AUT origins, not necessarily this frame, so it is insufficient.
        try { window.localStorage.clear(); } catch (e) { /* no localStorage */ }
        try { window.sessionStorage.clear(); } catch (e) { /* no sessionStorage */ }
    }
    cy.wait(sWait).then(() => {
        cy.clearAllCookies();
        cy.wait(sWait).then(() => {
            callback();
        });
    });
}

// Shared event fixtures, ported verbatim from tests/cypress/support/helper.js
// (eventArray) with events() PARAMETRIZED by client (the modern SDK has no
// global Countly — the only change vs legacy is `client` is passed explicitly
// instead of read off a global). First entry is a custom key ('a', gated by
// the 'events' consent bucket); the rest are internal [CLY]_* keys gated by
// their own feature buckets (see events plugin INTERNAL_KEY_CONSENT).
const eventArray = [
    { key: "a",                count: 1, segmentation: { 1: "1" } },
    { key: "[CLY]_view",       count: 2, segmentation: { 2: "2" } },
    { key: "[CLY]_nps",        count: 3, segmentation: { 3: "3" } },
    { key: "[CLY]_survey",     count: 4, segmentation: { 4: "4" } },
    { key: "[CLY]_star_rating", count: 5, segmentation: { 5: "5" } },
    { key: "[CLY]_orientation", count: 6, segmentation: { 6: "6" } },
    { key: "[CLY]_action",     count: 7, segmentation: { 7: "7" } },
];

/**
 * Tracks the eventArray through the modern events plugin.
 * @param {object} client - the createClient() instance
 * @param {string[]} [omitList] - event keys to skip
 */
function events(client, omitList) {
    for (var i = 0, len = eventArray.length; i < len; i++) {
        if (omitList) {
            if (omitList.indexOf(eventArray[i].key) === -1) {
                client.events.track(eventArray[i]);
            }
        } else {
            client.events.track(eventArray[i]);
        }
    }
}

/**
 * Current epoch ms. Ported verbatim from tests/cypress/support/helper.js.
 * @returns {number}
 */
function getTimestampMs() {
    return new Date().getTime();
}

/**
 * Flaky-test fine-tuner: re-checks on an interval until `waitTime` ms elapsed,
 * then runs the callback. Ported verbatim from tests/cypress/support/helper.js.
 * @param {number} startTime
 * @param {number} waitTime
 * @param {number} waitIncrement
 * @param {Function} continueCallback
 */
var waitFunction = function(startTime, waitTime, waitIncrement, continueCallback) {
    if (waitTime <= getTimestampMs() - startTime) {
        continueCallback();
    } else {
        cy.wait(waitIncrement).then(() => {
            waitFunction(startTime, waitTime, waitIncrement, continueCallback);
        });
    }
};

/**
 * Check common request params (parsed from a captured wire query string).
 * Copied VERBATIM from tests/cypress/support/helper.js (check_commons) — it
 * operates on a params object produced by turnSearchStringToObject and is
 * agnostic to how the request was captured. The modern wire matches the legacy:
 * sdk_name defaults to "countly-sdk-javascript" (constants.js DEFAULT_CONFIG),
 * av rides from cfg.appVersion (request-builder.js) and parses to 0 for "0.0".
 * @param {Object} paramsObject - object from search string
 */
function check_commons(paramsObject) {
    expect(paramsObject.timestamp).to.be.ok;
    expect(paramsObject.timestamp.toString().length).to.equal(13);
    expect(paramsObject.hour).to.be.within(0, 23);
    expect(paramsObject.dow).to.be.within(0, 7);
    expect(paramsObject.app_key).to.equal(appKey);
    expect(paramsObject.device_id).to.be.ok;
    expect(paramsObject.sdk_name).to.equal("countly-sdk-javascript");
    expect(paramsObject.sdk_version).to.be.ok;
    expect(paramsObject.t).to.be.within(0, 3);
    expect(paramsObject.av).to.equal(0); // av is 0 as we parsed parsable things
    if (!paramsObject.hc) { // hc is direct request
        expect(paramsObject.rr).to.be.above(-1);
    }
    expect(paramsObject.metrics._ua).to.be.ok;
}

/**
 * Turn a search string into an object with values parsed. Copied VERBATIM from
 * tests/cypress/support/helper.js (turnSearchStringToObject).
 * @param {String} searchString - search string
 * @returns {object} - object from search string
 */
function turnSearchStringToObject(searchString) {
    const searchParams = new URLSearchParams(searchString);
    const paramsObject = {};
    for (const [key, value] of searchParams.entries()) {
        try {
            paramsObject[key] = JSON.parse(decodeURIComponent(value)); // try to parse value
        }
        catch (e) {
            paramsObject[key] = decodeURIComponent(value);
        }
    }
    return paramsObject;
}

// Shared user-details fixture, ported VERBATIM from tests/cypress/support/helper.js
// (userDetailObj) — the user_details spec asserts against it.
const userDetailObj = {
    name: "Barturiana Sosinsiava",
    username: "bar2rawwen",
    email: "test@test.com",
    organization: "Dukely",
    phone: "+123456789",
    picture: "https://ps.timg.com/profile_images/52237/011_n_400x400.jpg",
    gender: "Non-binary",
    byear: 1987,
    custom: {
        "key1 segment": "value1 segment",
        "key2 segment": "value2 segment"
    }
};

/**
 * Validates the five default UTM tags on a user_details custom block. Copied
 * VERBATIM from tests/cypress/support/helper.js — operates on the parsed custom
 * object and is agnostic to how it was obtained.
 * @param {Object} aq - the user_details.custom object
 * @param {*} source - utm_source ("" expected-empty; undefined expected-absent)
 * @param {*} medium - utm_medium
 * @param {*} campaign - utm_campaign
 * @param {*} term - utm_term
 * @param {*} content - utm_content
 */
function validateDefaultUtmTags(aq, source, medium, campaign, term, content) {
    if (typeof source === "string") {
        expect(aq.utm_source).to.eq(source);
    }
    else {
        expect(aq.utm_source).to.not.exist;
    }
    if (typeof medium === "string") {
        expect(aq.utm_medium).to.eq(medium);
    }
    else {
        expect(aq.utm_medium).to.not.exist;
    }
    if (typeof campaign === "string") {
        expect(aq.utm_campaign).to.eq(campaign);
    }
    else {
        expect(aq.utm_campaign).to.not.exist;
    }
    if (typeof term === "string") {
        expect(aq.utm_term).to.eq(term);
    }
    else {
        expect(aq.utm_term).to.not.exist;
    }
    if (typeof content === "string") {
        expect(aq.utm_content).to.eq(content);
    }
    else {
        expect(aq.utm_content).to.not.exist;
    }
}

// Modern-ESM port of the legacy integrationMethods() battery
// (tests/cypress/support/helper.js ~446-504). The legacy version drove the
// `Countly.*` shim global; here we drive the modern createClient() instance
// DIRECTLY via the same mapping the shim's decorateLegacyInstance applies
// (src/legacy/shim.js). Purpose is a SMOKE TEST: call every conceivable SDK
// entry point and confirm nothing leaks/crashes — NOT exact request-count
// parity. Every call is OPTIONAL-CHAINED so a missing plugin/method no-ops
// instead of throwing.
//
// DROPPED legacy methods (no modern equivalent):
//   group_features      — shim-only consent groups; no core API
//   userData.unset      — no modern users op
//   collect_from_forms  — legacy no-op stub, not bridged
//   collect_from_facebook — legacy no-op stub, not bridged
//   opt_in / opt_out    — removed (ignore_visitor always false)
//   report_conversion   — deprecated alias of recordDirectAttribution (kept the canonical call)
/**
 * Exercises the full modern SDK surface on a createClient() instance.
 * @param {object} client - the createClient() instance
 */
function integrationMethods(client) {
    // device id (reads only)
    const idType = client?.deviceIdType;
    const id = client?.deviceId;
    void idType; void id;
    // consent
    client?.giveConsent?.('events');
    client?.getConsent?.();
    client?.hasConsent?.('events');
    client?.removeConsent?.('events');
    // offline mode
    client?.disableOfflineMode?.();
    // events
    client?.events?.track?.({ key: "test", count: 1, sum: 1, dur: 1, segmentation: { test: "test" } });
    client?.events?.startEvent?.("test");
    client?.events?.cancelEvent?.("gobbledygook");
    client?.events?.endEvent?.({ key: "test" });
    // attribution
    client?.attribution?.recordDirectAttribution?.({ campaign_id: "camp_id", campaign_user: "camp_user_id" });
    // user details
    client?.users?.set?.({ name: "Test User", email: "test@example.com" });
    // userData ops (immediate-send is fine)
    client?.users?.set?.({ "custom-property": "custom-value" });
    client?.users?.setOnce?.({ "unique-property": "unique-value" });
    client?.users?.inc?.("counter");
    client?.users?.inc?.("counter", 5);
    client?.users?.mul?.("value", 2);
    client?.users?.max?.("max-value", 100);
    client?.users?.min?.("min-value", 1);
    client?.users?.push?.("array-property", "new-value");
    client?.users?.pushUnique?.("unique-array", "unique-item");
    client?.users?.pull?.("array-property", "value-to-remove");
    client?.users?.save?.();
    // apm
    client?.apm?.recordCustomTrace?.({ name: "name", stz: 1, type: "type" });
    // crashes
    client?.crashes?.report?.({ error: "error", stack: "stack" });
    client?.crashes?.addBreadcrumb?.("error");
    client?.crashes?.enableCrashReporting?.();
    // ab testing — fire-and-forget; swallow the rejection (shim does the same:
    // when networking is off the direct GET rejects and would otherwise surface
    // as an unhandled promise rejection that fails the test).
    client?.abTesting?.enrollIntoABTestsForKeys?.(["test-key"])?.catch?.(() => {});
    // remote config
    client?.remoteConfig?.fetch?.().catch?.(() => {});
    client?.remoteConfig?.getAll?.();
    // sessions (modern has no track_sessions; begin/update/end exercise it)
    client?.sessions?.begin?.();
    client?.sessions?.update?.(30);
    client?.sessions?.end?.();
    // views (track_pageview / track_view)
    client?.views?.startAutoStoppedView?.("/page");
    // autotrack plugins
    client?.clicks?.track?.();
    client?.scrolls?.track?.();
    client?.links?.track?.();
    client?.forms?.track?.();
    // content
    client?.content?.enterContentZone?.();
    client?.content?.refreshContentZone?.();
    client?.content?.exitContentZone?.();
    // device id changes
    client?.changeDeviceID?.("new-device-id", { merge: true });
    client?.changeDeviceID?.("custom-device-id", { merge: false });
    // feedback
    client?.feedback?.presentRating?.();
    client?.feedback?.presentNPS?.();
    client?.feedback?.presentSurvey?.();
    client?.starRating?.recordRating?.({ widget_id: "test-id", rating: 5 });
    client?.feedback?.reportFeedback?.({ _id: "test-id", type: "rating" }, { rating: 5 });
    client?.feedback?.getWidgets?.().then?.(() => {}).catch?.(() => {});
}

// Modern-ESM analog of the legacy createFakeRequestHandler utility. The legacy
// fake_request_handler was a shim-only fakeableTransport interceptor; the modern
// SDK's injectable Transport IS that seam, so this wraps a capturing transport
// and exposes the same query surface. `.transport` is passed to
// createClient({ transport }); the optional onRequest(req) maps its
// {status, responseText} return onto the transport response (false/undefined =>
// default 200 Success), mirroring the legacy handler contract. sent[] entries
// are the modern request objects: { url, method, payload, functionName }.
// @param {{ onRequest?: (req: object) => ({status:number,responseText:string}|false|undefined) }} [opts]
function createFakeRequestHandler(opts = {}) {
    const sent = [];
    const onRequest = typeof opts.onRequest === 'function' ? opts.onRequest : null;
    const transport = {
        get sent() { return sent; },
        async send(req) {
            sent.push(req);
            let resp = onRequest ? onRequest(req) : undefined;
            if (resp === false || resp === undefined || resp === null) {
                resp = { status: 200, responseText: '{"result":"Success"}' };
            }
            const ok = resp.status >= 200 && resp.status < 300;
            return { ok, status: resp.status, body: resp.responseText || '', durationMs: 0 };
        },
        destroy() {},
    };
    return {
        transport,
        getRequests: () => sent,
        clear: () => { sent.length = 0; },
        findByParam: (k, v) => sent.filter((r) => r.payload && r.payload[k] === v),
        findByFunction: (n) => sent.filter((r) => r.functionName === n),
    };
}

/**
 * What waits to be sent: the requests parked in the shared list while sending fails, then the live queue of the client
 * @param {String} key - app key, the default test app key if not given
 * @returns {Array<Object>} the request envelopes, in the order they would be sent
 */
function waitingRequests(key) {
    var shared = JSON.parse(window.localStorage.getItem("countly:" + (key || appKey) + ":queue") || "[]");
    var live = window.__cly && typeof window.__cly.snapshotQueues === "function" ? window.__cly.snapshotQueues().rq : [];
    return (Array.isArray(shared) ? shared : []).concat(live);
}

module.exports = {
    haltAndClearStorage,
    waitingRequests,
    sWait,
    appKey,
    validateDefaultUtmTags,
    eventArray,
    events,
    getTimestampMs,
    waitFunction,
    check_commons,
    turnSearchStringToObject,
    userDetailObj,
    integrationMethods,
    createFakeRequestHandler,
};
