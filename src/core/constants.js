export const BusEvent = /* @__PURE__ */ Object.freeze({
  FLUSH:             'flush',
  HALT:              'halt',
  RESUME:            'resume',
  DESTROY:           'destroy',
  // Fired BEFORE a consent change takes effect, payload { before, after, silent, source }
  // with the planned state, so features stop work while its consent still holds.
  CONSENT_WILL_CHANGE: 'consent:will-change',
  CONSENT_CHANGED:   'consent:changed',
  // Fired in the temporary consent mode when the visitor refuses, after what was recorded is deleted.
  CONSENT_REFUSED:   'consent:refused',
  // Fired SYNCHRONOUSLY on a non-merge device-id change BEFORE the id is swapped,
  // so plugins can finalize state under the OLD identity (e.g. sessions ends the
  // active session under the old id — legacy ends-then-swaps).
  DEVICE_ID_WILL_CHANGE: 'deviceId:will-change',
  // Fired on a non-merge device-id change after the views were stopped and the
  // pending events and profile changes were queued under the old id, so the
  // sessions plugin ends the running session last, still under the old id.
  END_SESSION_FOR_ID_CHANGE: 'deviceId:end-session',
  DEVICE_ID_CHANGED: 'deviceId:changed',
  REQUEST_ENQUEUED:  'request:enqueued',
  REQUEST_SENT:      'request:sent',
  REQUEST_FAILED:    'request:failed',
  // Fired by the event queue for every buffered event — the journey-trigger
  // listener (content plugin) matches event keys against SBS `jte`.
  EVENT_QUEUED:      'event:queued',
  SBS_CHANGED:       'sbs:changed',
  SBS_FETCH_FAILED:  'sbs:fetch-failed',
  // payload: { answer, url, deviceId, deviceIdType, ms } of a live server answer, never of stored settings
  SBS_ANSWER:        'sbs:answer',
  // Fired once per run, when the wait for the first behavior settings answer
  // ends. Payload: { answered, settingsAtInit } - answered is true when the
  // answer arrived and is in use; settingsAtInit is true when stored or
  // provided settings were in use at init.
  SBS_SETTLED:       'sbs:settled',
  OPTED_OUT:         'tracking:opted-out',
  OPTED_IN:          'tracking:opted-in',
  // Fired after a device ID change with merge, once a request was sent and no merge request waits any more: what had to
  // reach the server after it can go out.
  MERGE_SENT:        'deviceId:merge-sent',
  // Fired when another tab of the site stored something that holds for the whole site: { name, value }, with the name
  // "optout" or "remote-config" and the value null when the tab removed it.
  OTHER_TAB_STORED:  'tabs:stored',
  // Payload: { resumed } - true when a live session cookie continued the
  // session without a begin_session request.
  SESSION_BEGAN:     'session:began',
  // Fired by the sessions plugin's end() when a REAL session end happens
  // (started + consent + tracking gates passed), BEFORE the end request — so
  // view tracking can close the current auto-stopped view (legacy end_session
  // → #reportViewDuration).
  SESSION_ENDED:     'session:ended',
  // Fired by the views plugin's emitClose BEFORE the close [CLY]_view is
  // queued, so view-tied subscribers (scrolls) emit their data ahead of the
  // close — preserves [scroll, view-close, view-open] ordering. Payload:
  // { name, viewId, dur }.
  VIEW_ENDED:        'view:ended',
  // Fired after the start of a view is queued. Payload: { name, viewId }.
  VIEW_STARTED:      'view:started',
  // Fired by the ab-testing plugin after a successful enrollIntoVariant. The
  // remote-config plugin deletes the stored values and, with automatic
  // triggers, downloads them again.
  AB_VARIANT_ENROLLED: 'ab:variant-enrolled',
  // Fired once the stored state is read, before the startup requests (health
  // check, behavior settings), so automatic sessions begin ahead of them.
  READY: 'client:ready',
  // Fired after changeServerUrl switched to a new server URL. Payload: { url }.
  SERVER_URL_CHANGED: 'server-url:changed',
  // changeAppKey, in this order: APP_KEY_WILL_CHANGE while the previous app key
  // is still in use, so that the running views stop under it; then
  // END_SESSION_FOR_APP_KEY_CHANGE after the pending events and profile changes
  // were queued, so that the session ends last; then APP_KEY_CHANGED with the
  // new key in use. Payload of the last: { before, after }.
  APP_KEY_WILL_CHANGE: 'appKey:will-change',
  END_SESSION_FOR_APP_KEY_CHANGE: 'appKey:end-session',
  APP_KEY_CHANGED: 'appKey:changed',
});

export const ClientEvent = /* @__PURE__ */ Object.freeze({
  REQUEST_SENT:   'request:sent',
  REQUEST_FAILED: 'request:failed',
});

export const DeviceIdType = /* @__PURE__ */ Object.freeze({
  DEVELOPER_SUPPLIED: 'developer-supplied',
  SDK_GENERATED:      'sdk-generated',
  TEMPORARY_ID:       'temporary-id',
  // Internal 4th type (legacy CC Constants.js DeviceIdTypeInternalEnums.URL_PROVIDED=3):
  // produced only by the legacy browser entry's ?cly_device_id= resolution;
  // collapses to DEVELOPER_SUPPLIED in the public legacy API.
  URL_PROVIDED:       'url-provided',
});

// Numeric wire values for the `t` param (legacy DeviceIdTypeInternalEnums;
// stamped at ENQUEUE time — see request-queue.push).
export const DEVICE_ID_TYPE_TO_NUMERIC = /* @__PURE__ */ Object.freeze({
  'developer-supplied': 0,
  'sdk-generated':      1,
  'temporary-id':       2,
  'url-provided':       3,
});

// The cross-SDK Countly temporary-id placeholder (web/Android/iOS all use the
// bracketed literal). Never reaches the wire — temp-mode
// requests are held and rewritten on exit.
export const TEMPORARY_ID_VALUE = '[CLY]_temp_id';

/**
 * The internal events of the guide (§ Events, Internal Events). Any other key,
 * "[CLY]_" prefixed or not, is a custom event.
 */
export const INTERNAL_EVENT_KEYS = /* @__PURE__ */ Object.freeze([
  '[CLY]_view', '[CLY]_nps', '[CLY]_survey', '[CLY]_star_rating',
  '[CLY]_orientation', '[CLY]_action', '[CLY]_push_action',
  '[CLY]_content_shown', '[CLY]_content_interacted',
  // recorded by an app or a library that observes AI models (guide § AI Observability)
  '[CLY]_llm_interaction', '[CLY]_llm_tool_used', '[CLY]_llm_tool_usage_parameter', '[CLY]_llm_interaction_feedback',
]);

/**
 * Whether an event key is one of the internal events.
 * @param {any} key
 * @returns {boolean}
 */
export const isInternalEventKey = (key) => INTERNAL_EVENT_KEYS.indexOf(key) !== -1;

export const LogLevel = /* @__PURE__ */ Object.freeze({
  ERROR:   'error',
  WARN:    'warn',
  INFO:    'info',
  DEBUG:   'debug',
  VERBOSE: 'verbose',
});

const LEVEL_RANK = { error: 0, warn: 1, info: 2, debug: 3, verbose: 4 };
export const logLevelAllows = (configured, requested) =>
  LEVEL_RANK[requested] <= LEVEL_RANK[configured];

export const DEFAULT_CONFIG = /* @__PURE__ */ Object.freeze({
  sdkName:            'javascript_native_web',
  sdkVersion:         '__SDK_VERSION__',           // replaced at build time
  // Legacy parity (countly-sdk-js): `app_version` defaults to "0.0" when the
  // caller omits it, and rides on every request as `av` (request-builder.js
  // buildBase) and on the health-check as `metrics._app_version` (client.js
  // sendHealthCheck). Previously ONLY the legacy shim injected this default;
  // it now lives in the core so every entry (browser/edge/legacy) reports
  // a consistent `av`. A caller-supplied `appVersion` still wins via the
  // `{ ...DEFAULT_CONFIG, ...userConfig }` merge.
  appVersion:         '0.0',
  // Default minimum level for BOTH sinks (console + custom logger): 'debug'
  // leaves out only the noisy verbose lines. The console is still OFF by
  // default (enableConsoleLogging below).
  logLevel:           'debug',
  // Single master switch for the console log sink (
  // revision). Default false → the SDK is SILENT on the console out of the box
  // (legacy parity); set true to print, honoring `logLevel`. Does NOT gate a
  // custom `logger` callback, which always receives every passing level.
  enableConsoleLogging: false,
  maxQueueSize:       1000,
  maxEventBatchSize:  100,
  requestTimeoutMs:   30_000,
  // Legacy-parity fail-timeout (legacy `Countly.failTimeout`, default 60 s).
  // After ANY drain failure the RequestQueue pauses the next attempts for
  // this many ms — protects against tight retry loops against a failing
  // endpoint (fast 4xx / network noise) that the server-friendly `backoff`
  // (which only triggers on SLOW responses) doesn't catch.
  failTimeoutMs:      60_000,
  heartbeatMs:        500,
  useSendBeacon:      true,
  forcePost:          true,
  botDetection:       true,
  // Every remote config download also enrolls the user in the A/B tests of
  // the returned keys (oi=1). Off by default (guide § A/B Testing).
  enrollABonRCDownload: false,
  // Sessions follow the app's own calls unless a platform entry with an app
  // lifecycle (the browser entry) turns automatic session tracking on.
  manualSessionControl: true,
  // RC automatic triggers (guide § Remote Config). Default false (spec-pure):
  // when true the SDK auto-downloads RC values on init, device-id change,
  // temp-id exit, remote-config consent granted after init, and enroll-to-keys.
  enableRemoteConfigAutomaticTriggers: false,
  requireConsent:     false,
  clearStoredID:      false,
  disableSBSUpdates:  false,
  // Legacy-parity `enable_orientation_tracking` (browser, default ON). When true
  // the orientation() plugin no-ops — no [CLY]_orientation events, no listeners.
  // The legacy shim inverts `enable_orientation_tracking` → this flag.
  disableOrientationTracking: false,
  // Legacy-parity `Countly.noHeartBeat` toggle. When true the client skips
  // starting its internal request-queue drain timer; the host (or the legacy
  // shim) drives draining manually. Default false → heartbeat runs.
  disableHeartbeat:   false,
  // Legacy-parity request-suppression modes (legacy `test_mode` / `offline_mode`):
  //   - offlineMode: full offline. The request queue accumulates but is never
  //     drained, AND all direct sends (health-check, SBS, remote-config,
  //     feedback) are suppressed; the device id is the [CLY]_temp_id
  //     placeholder. Mirrors legacy `offline_mode`. Health-check and SBS replay
  //     on exit; remote-config and feedback reject (caller re-requests).
  //   - testMode: the request queue accumulates but is never drained to the
  //     network; direct requests (health-check / server-config) STILL fire.
  //     Mirrors legacy `test_mode` ("request queue won't be processed").
  // Both leave the queue inspectable; neither clears it.
  offlineMode:        false,
  testMode:           false,
  backoff: Object.freeze({
    enabled:            true,
    acceptedTimeoutMs:  10_000,
    queueFullnessRatio: 0.5,
    requestAgeHours:    24,
    pauseMs:            60_000,
  }),
});

// 18 consent buckets. The first 14 mirror legacy `Countly.features`.
// The 4 extras — `metrics`, `content`, `push`,
// `accessory-devices` — are INTENTIONAL forward-compat additions (the design
// keeps the superset): metrics gates the device-metadata side
// channel, and content/push/accessory-devices gate browser surfaces legacy
// lacked a dedicated bucket for. Do NOT prune to 14.
export const CONSENT_FEATURES = /* @__PURE__ */ Object.freeze([
  'sessions', 'events', 'views', 'users', 'crashes', 'location',
  'star-rating', 'apm', 'feedback', 'remote-config', 'attribution', 'metrics',
  // Spec-required buckets for browser auto-tracking + push/content surfaces.
  'clicks', 'scrolls', 'forms', 'content', 'push',
]);

/**
 * The consent feature names (guide § User Consent, Exposing Available
 * Features for Consent), so that apps don't type them by hand.
 */
export const ConsentFeature = /* @__PURE__ */ Object.freeze({
  SESSIONS: 'sessions',
  EVENTS: 'events',
  VIEWS: 'views',
  USERS: 'users',
  CRASHES: 'crashes',
  LOCATION: 'location',
  STAR_RATING: 'star-rating',
  APM: 'apm',
  FEEDBACK: 'feedback',
  REMOTE_CONFIG: 'remote-config',
  ATTRIBUTION: 'attribution',
  METRICS: 'metrics',
  CLICKS: 'clicks',
  SCROLLS: 'scrolls',
  FORMS: 'forms',
  CONTENT: 'content',
  PUSH: 'push',
});

export const SERVER_LIMITS_DEFAULT = /* @__PURE__ */ Object.freeze({
  maxKeyLength:             128,
  // Server limits table, "Value size limit" (key `lvs`): default 256 chars.
  maxValueSize:             256,
  maxSegmentationValues:    100,
  maxBreadcrumbCount:       100,
  maxStackTraceLines:       30,
  maxStackTraceLineLength:  200,
});
