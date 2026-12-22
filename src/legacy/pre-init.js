import { getGlobal } from '../core/global.js';

/**
 * The legacy `Countly.*` functions that record or change something, as
 * "function" or "object.function". Before init, a call to one of them waits
 * in `Countly.q` and runs at the end of init, in order.
 */
export const PRE_INIT_QUEUED_FUNCTIONS = /* @__PURE__ */ Object.freeze([
  'add_event', 'track_event', 'start_event', 'end_event',
  'begin_session', 'end_session', 'session_duration', 'track_sessions',
  'track_pageview', 'track_view', 'track_clicks', 'track_scrolls', 'track_links', 'track_forms',
  'collect_from_forms', 'collect_from_facebook',
  'user_details', 'uploadUserProfilePicture',
  'add_log', 'clear_crash_breadcrumbs', 'log_error', 'recordError', 'track_errors',
  'report_conversion', 'recordDirectAttribution', 'report_trace',
  'fetch_remote_config', 'enrollUserToAb',
  'group_features', 'add_consent', 'remove_consent', 'remove_consent_internal', 'giveConsent', 'removeConsent',
  'set_consent', 'add_all_consents', 'remove_all_consents', 'check_all_consents',
  'set_location', 'disable_location_tracking', 'add_custom_network_request_headers',
  'enable_offline_mode', 'disable_offline_mode', 'attempt_to_send_stored_requests', 'test_mode_rq',
  'change_server_url', 'change_app_key', 'flush_queues',
  'replace_all_app_keys_in_queue_with_current_app_key', 'remove_different_app_keys_from_queue',
  'change_id', 'set_id',
  'get_available_feedback_widgets', 'getFeedbackWidgetData', 'present_feedback_widget',
  'reportFeedbackWidgetManually', 'recordRatingWidgetWithID', 'presentRatingWidgetWithID',
  'initializeRatingWidgets', 'enableRatingWidgets',
  'report_feedback', 'show_feedback_popup', 'initialize_feedback_popups', 'enable_feedback',
  'opt_out', 'opt_in', 'recordMetrics',
  'enable_push_notifications', 'disable_push_notifications', 'set_push_notification_listener', 'record_push_action',
  'content.enterContentZone', 'content.refreshContentZone', 'content.exitContentZone', 'content.previewContent',
  'content.setGlobalContentSegmentation', 'content.setTheme',
  'feedback.showNPS', 'feedback.showSurvey', 'feedback.showRating',
  'remoteConfig.exitABTestsForKeys', 'remoteConfig.registerDownloadCallback', 'remoteConfig.removeDownloadCallback',
  'remoteConfig.clearAll', 'remoteConfig.testingDownloadVariantInformation',
  'remoteConfig.testingDownloadExperimentInformation', 'remoteConfig.testingEnrollIntoVariant',
  'userData.set', 'userData.set_once', 'userData.unset', 'userData.increment', 'userData.increment_by',
  'userData.multiply', 'userData.max', 'userData.min', 'userData.push', 'userData.push_unique', 'userData.pull',
  'userData.save',
]);

/** The most calls made before init that wait in `Countly.q`, so that a page that never starts the SDK keeps no more. */
export const PRE_INIT_CALL_LIMIT = 1000;

/**
 * The legacy `Countly.*` functions that return a value, as "function" or
 * "object.function", with the value they return before init.
 */
export const PRE_INIT_VALUES = /* @__PURE__ */ Object.freeze({
  get_device_id: undefined,
  get_device_id_type: undefined,
  get_remote_config: undefined,
  'remoteConfig.testingGetAllVariants': undefined,
  'remoteConfig.testingGetVariantsForKey': null,
  'remoteConfig.testingGetAllExperimentInfo': undefined,
  check_consent: false,
  check_any_consent: false,
  cancel_event: false,
  sdk_name: 'javascript_native_web',
  sdk_version: '__SDK_VERSION__',
});

/**
 * Mark a function as a stand-in that the SDK replaces with its own, so that
 * a queued call never runs it a second time.
 * @param {Function} fn - the stand-in
 * @returns {Function} fn
 */
export function markPreInit(fn) {
  Object.defineProperty(fn, 'clyPreInit', { value: true });
  return fn;
}

/**
 * Whether a value is a stand-in function made by `markPreInit`.
 * @param {any} value
 * @returns {boolean}
 */
export function isPreInitStandIn(value) {
  return typeof value === 'function' && value.clyPreInit === true;
}

/**
 * Whether a Countly object is that of an earlier release of the SDK, which a
 * page can load too, for example a pinned copy in a tag manager.
 * @param {any} countly
 * @returns {'runs'|'loaded'|null} whether it was started or only loaded; null for any other object
 */
export function earlierRelease(countly) {
  if (!countly || typeof countly !== 'object' || countly.clySdk === true) return null;
  if (typeof countly.init !== 'function' || isPreInitStandIn(countly.init)) return null;
  return Object.keys(countly.i ?? {}).length > 0 ? 'runs' : 'loaded';
}

/**
 * The counts of the calls made before init: kept and ignored ones. They are
 * kept on the Countly object itself, so that the loader and the SDK, which
 * can be built apart, share them.
 * @param {Record<string, any>} countly - the Countly object
 * @returns {{ kept: number, ignored: number }}
 */
export function preInitCalls(countly) {
  if (!countly.clyPreInitCalls) {
    Object.defineProperty(countly, 'clyPreInitCalls', { value: { kept: 0, ignored: 0 } });
  }
  return countly.clyPreInitCalls;
}

/**
 * Whether a page or a web worker runs this code, where a call made before
 * init waits for init. Elsewhere, for example where a server renders the
 * pages, the SDK is never started, so such a call is ignored.
 * @returns {boolean}
 */
export function callsWaitForInit() {
  if (typeof window !== 'undefined') return true;
  const g = getGlobal();
  return typeof g.WorkerGlobalScope === 'function' && g instanceof g.WorkerGlobalScope;
}

/**
 * Give a Countly object the SDK's functions before the SDK itself runs; the
 * SDK replaces them with its own. A function that returns a value returns
 * the one it has before init. A call to any other one waits in `Countly.q`,
 * with the time it was made, which the events it records carry, up to
 * PRE_INIT_CALL_LIMIT calls. Functions that are already there are kept.
 * @param {Record<string, any>} countly - the Countly object the loader makes or finds
 * @param {boolean} keepsCalls - whether calls wait for init, as they do in a page or a web worker
 */
export function addPreInitFunctions(countly, keepsCalls) {
  const counts = preInitCalls(countly);
  if (!Array.isArray(countly.q)) countly.q = [];
  for (const path of PRE_INIT_QUEUED_FUNCTIONS) {
    const parts = path.split('.');
    const name = parts.pop();
    const group = parts[0];
    let owner = countly;
    if (group) {
      if (!countly[group] || typeof countly[group] !== 'object') countly[group] = {};
      owner = countly[group];
    }
    if (typeof owner[name] === 'function') continue;
    owner[name] = markPreInit((...args) => {
      if (!keepsCalls) return;
      if (counts.kept >= PRE_INIT_CALL_LIMIT) {
        counts.ignored++;
        return;
      }
      counts.kept++;
      const call = () => {
        const target = group ? countly[group] : countly;
        const fn = target && target[name];
        if (typeof fn === 'function' && !isPreInitStandIn(fn)) fn.apply(target, args);
      };
      call.clyCalledAt = Date.now();
      call.clyName = path;
      countly.q.push(call);
    });
  }
  for (const path of Object.keys(PRE_INIT_VALUES)) {
    const parts = path.split('.');
    const name = parts.pop();
    const group = parts[0];
    let owner = countly;
    if (group) {
      if (!countly[group] || typeof countly[group] !== 'object') countly[group] = {};
      owner = countly[group];
    }
    if (typeof owner[name] !== 'function') owner[name] = markPreInit(() => PRE_INIT_VALUES[path]);
  }
}
