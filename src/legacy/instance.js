import { TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC, CONSENT_FEATURES } from '../core/constants.js';
import { isReferrerUsable } from './utm-referrer.js';
import { LEGACY_HOOK_NAMES, LEGACY_HOOK_DEFAULTS } from './legacy-config.js';
import { sdkAddListener } from '../core/zone-free.js';

/** Legacy `userData.*` operator names. */
export const USER_DATA_OPERATIONS = Object.freeze([
  'set', 'set_once', 'unset', 'increment', 'increment_by', 'multiply', 'max', 'min', 'push', 'push_unique', 'pull',
]);

/**
 * Every legacy instance method the facade exposes as an own function. The
 * shim derives the global `Countly.*` delegations from this list, so a method
 * added to the facade becomes reachable on the global object automatically.
 */
export const LEGACY_INSTANCE_METHOD_NAMES = Object.freeze([
  'add_event', 'track_event', 'start_event', 'end_event', 'cancel_event',
  'begin_session', 'end_session', 'session_duration', 'track_sessions',
  'track_pageview', 'track_view', 'track_clicks', 'track_scrolls', 'track_links', 'track_forms',
  'collect_from_forms', 'collect_from_facebook',
  'user_details', 'uploadUserProfilePicture',
  'add_log', 'log_error', 'recordError', 'track_errors',
  'report_conversion', 'recordDirectAttribution', 'report_trace',
  'fetch_remote_config', 'get_remote_config', 'enrollUserToAb',
  'group_features', 'add_consent', 'remove_consent', 'remove_consent_internal', 'check_consent', 'check_any_consent',
  'enable_offline_mode', 'disable_offline_mode', 'attempt_to_send_stored_requests', 'test_mode_rq',
  'change_server_url', 'change_app_key', 'flush_queues',
  'replace_all_app_keys_in_queue_with_current_app_key', 'remove_different_app_keys_from_queue',
  'change_id', 'set_id', 'get_device_id', 'get_device_id_type', 'sdk_name', 'sdk_version',
  'get_available_feedback_widgets', 'getFeedbackWidgetData', 'present_feedback_widget',
  'reportFeedbackWidgetManually', 'recordRatingWidgetWithID', 'presentRatingWidgetWithID',
  'initializeRatingWidgets', 'enableRatingWidgets',
  'report_feedback', 'show_feedback_popup', 'initialize_feedback_popups', 'enable_feedback',
  'opt_out', 'opt_in',
  'enable_push_notifications', 'disable_push_notifications', 'set_push_notification_listener', 'record_push_action',
  'getViewName', 'getViewUrl', 'getSearchQuery', 'serialize', 'deserialize',
]);

/**
 * Public device-id-type numeric (0 developer supplied, 1 SDK generated,
 * 2 temporary, 3 URL provided); unknown/unresolved reads as -1.
 * @param {string|undefined} type
 * @returns {number}
 */
export function publicDeviceIdType(type) {
  const n = DEVICE_ID_TYPE_TO_NUMERIC[type];
  return n === undefined ? -1 : n;
}

/**
 * Recorder for `userData.*` calls made before init. The calls are kept in
 * order and replayed on the instance that init creates, where the users
 * plugin combines them like any other call.
 * @returns {Record<string, Function> & { isEmpty: () => boolean, take: () => Array<[string, any[]]> }}
 */
export function createUserDataBuffer() {
  let calls = [];
  const buffer = {};
  for (const op of USER_DATA_OPERATIONS) {
    buffer[op] = (...args) => { calls.push([op, args]); };
  }
  /** @returns {boolean} true when no call was recorded */
  buffer.isEmpty = () => calls.length === 0;
  /** @returns {Array<[string, any[]]>} the recorded calls; the recorder starts empty again */
  buffer.take = () => { const out = calls; calls = []; return out; };
  return buffer;
}

/**
 * Maps each legacy `userData.*` operation onto the users plugin call that
 * records the same change.
 * @param {object} client - core client
 * @returns {Record<string, Function>}
 */
const userDataCalls = (client) => ({
  set:          (key, value) => client.users?.setProperty(key, value),
  set_once:     (key, value) => client.users?.setOnce({ [key]: value }),
  unset:        (key)        => client.users?.setProperty(key, ''),
  increment:    (key)        => client.users?.inc(key, 1),
  increment_by: (key, n)     => client.users?.inc(key, n),
  multiply:     (key, n)     => client.users?.mul(key, n),
  max:          (key, n)     => client.users?.max(key, n),
  min:          (key, n)     => client.users?.min(key, n),
  push:         (key, value) => client.users?.push(key, value),
  push_unique:  (key, value) => client.users?.pushUnique(key, value),
  pull:         (key, value) => client.users?.pull(key, value),
});

/**
 * Build the legacy `Countly.*` instance surface as a prototype view over a
 * core client: legacy methods are own properties of the returned object, every
 * core member is inherited, and the core client itself is never written to.
 *
 * @param {object} client - core client (createClient result)
 * @param {Object} [deps]
 * @param {() => void} [deps.drainQueue] - replays the pre-init `Countly.q` buffer
 * @param {{ get: () => any, set: (v: any) => void }} [deps.remoteConfig] - storage for the legacy `remote_config` flag/callback
 * @param {Array<[string, any[]]>} [deps.pendingCustom] - `userData.*` calls recorded before init, replayed in order
 * @param {Partial<Record<'getViewName'|'getViewUrl'|'getSearchQuery'|'serialize'|'deserialize', Function>>} [deps.hooks]
 *   per-instance overrides of the legacy hook functions (init option or `Countly.<hook>` global)
 */
export function createLegacyInstance(client, deps = {}) {
  const drainQueue = typeof deps.drainQueue === 'function' ? deps.drainQueue : () => {};
  const remoteConfigSlot = deps.remoteConfig;
  const hooks = { ...LEGACY_HOOK_DEFAULTS };
  for (const name of LEGACY_HOOK_NAMES) {
    if (typeof deps.hooks?.[name] === 'function') hooks[name] = deps.hooks[name];
  }
  const facade = Object.create(client);
  Object.defineProperty(facade, 'client', { value: client, enumerable: false });

  const logger = () => client._internals?.logger;
  let unloadAttached = false;
  const consentGroups = {};

  const sendEventsForced = () => {
    drainQueue();
    client.events?.flush();
    return client.flush?.();
  };

  const expandConsentInput = (f, markOptin = false, seen = new Set()) => {
    const list = Array.isArray(f) ? f : [f];
    const out = [];
    for (const name of list) {
      const group = consentGroups[name];
      if (group) {
        if (seen.has(name)) continue;
        seen.add(name);
        if (markOptin) group.optin = true;
        out.push(...expandConsentInput(group.features, markOptin, seen));
      } else {
        out.push(name);
      }
    }
    return out;
  };

  const calls = userDataCalls(client);
  const userData = {};
  for (const op of USER_DATA_OPERATIONS) {
    userData[op] = (...args) => {
      drainQueue();
      calls[op](...args);
    };
  }
  /**
   * Send the pending profile changes: drain `Countly.q`, move the buffered
   * events into a request first, then save through the users plugin.
   * @returns {any}
   */
  userData.save = () => {
    sendEventsForced();
    return client.users?.save();
  };
  for (const [op, args] of Array.isArray(deps.pendingCustom) ? deps.pendingCustom : []) {
    if (typeof userData[op] === 'function') userData[op](...args);
  }

  const methods = {
    add_event(e) {
      drainQueue();
      client.events?.track(e);
    },
    track_event(e) { facade.add_event(e); },
    start_event(key) {
      if (client.events?._hasTimer?.(key)) return;
      client.events?.startEvent?.(key);
    },
    end_event(e) {
      const ev = typeof e === 'string' ? { key: e } : e;
      if (ev?.key && client.events?._hasTimer?.(ev.key)) drainQueue();
      client.events?.endEvent?.(ev);
    },
    cancel_event(key) { return client.events?.cancelEvent?.(key) === true; },
    /**
     * @param {boolean} [noHeartBeat] - true disables automatic session_duration extension
     * @param {boolean} [force] - true sends begin_session even while a session cookie is live
     */
    begin_session(noHeartBeat, force) {
      client.sessions?.begin({ force: force === true, autoExtend: !noHeartBeat });
    },
    /**
     * End the session with end_session. Ignored with a warning while the
     * sessions are automatic (after track_sessions or with the server setting
     * ast). The legacy arguments stay accepted; `force` is no longer needed,
     * because an explicit end always ends.
     * @param {number} [sec] - seconds to report instead of the measured time
     */
    end_session(sec) {
      client.sessions?.end(sec);
    },
    session_duration(sec) { return client.sessions?.update(sec); },
    track_sessions() {
      client.sessions?._startAutomatic?.();
      if (unloadAttached || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
      unloadAttached = true;
      sdkAddListener(window, 'beforeunload', () => {
        drainQueue();
        client.events?.flush();
      });
    },
    track_pageview(page, ignoreList, segs) {
      if (Array.isArray(page)) {
        ignoreList = page;
        page = null;
      }
      const name = page ?? hooks.getViewName();
      if (ignoreList && ignoreList.length) {
        for (let i = 0; i < ignoreList.length; i++) {
          try {
            if (new RegExp(ignoreList[i]).test(name)) {
              logger()?.info?.('track_pageview, ignoring the page: ' + name);
              client.views?.stop();
              return;
            }
          } catch (ex) {
            logger()?.error?.('track_pageview, problem with ignore list item: ' + ignoreList[i], ex);
          }
        }
      }
      const segments = { ...(segs || {}) };
      const fresh = client.utm?.freshTags;
      if (fresh && Object.keys(fresh).length) {
        for (const tag in fresh) {
          if (segments['utm_' + tag] === undefined) segments['utm_' + tag] = fresh[tag];
        }
      }
      if (isReferrerUsable(undefined, client.config?.ignoreReferrers)) {
        segments.referrer = document.referrer;
      }
      client.views?.startAutoStoppedView(name, segments);
    },
    track_view(page, ignoreList, segs) { facade.track_pageview(page, ignoreList, segs); },
    track_clicks(parent) { return client.clicks?.track?.(parent); },
    track_scrolls(parent) { return client.scrolls?.track?.(parent); },
    track_links(parent) { return client.links?.track?.(parent); },
    track_forms(parent, trackHidden) { return client.forms?.track?.(parent, trackHidden); },
    collect_from_forms(parent, useCustom) { return client.forms?.collectUserDetails?.(parent, useCustom); },
    /**
     * Record the visitor's Facebook profile (`FB.api('/me')`) as user
     * details. `custom` maps a custom property key to a dotted path in the
     * profile, for example `{ city: 'location.name' }`.
     * @param {Record<string, string>} [custom]
     */
    collect_from_facebook(custom) {
      if (typeof window === 'undefined') {
        logger()?.warn?.('collect_from_facebook, window object is not available. Not collecting from Facebook.');
        return;
      }
      const fb = window.FB;
      if (!fb || typeof fb.api !== 'function') {
        logger()?.error?.('collect_from_facebook, Facebook SDK is not available');
        return;
      }
      logger()?.info?.('collect_from_facebook, Starting to collect possible user data');
      fb.api('/me', (resp) => {
        if (!resp || typeof resp !== 'object') return;
        const data = {};
        if (resp.name) data.name = resp.name;
        if (resp.email) data.email = resp.email;
        if (resp.gender === 'male') data.gender = 'M';
        else if (resp.gender === 'female') data.gender = 'F';
        if (typeof resp.birthday === 'string') {
          const byear = resp.birthday.split('/').pop();
          if (byear && byear.length === 4) data.byear = byear;
        }
        if (resp.work && resp.work[0] && resp.work[0].employer && resp.work[0].employer.name) {
          data.organization = resp.work[0].employer.name;
        }
        if (custom && typeof custom === 'object') {
          data.custom = {};
          for (const key of Object.keys(custom)) {
            if (typeof custom[key] !== 'string') continue;
            let value = resp;
            for (const part of custom[key].split('.')) {
              value = value !== null && typeof value === 'object' ? value[part] : undefined;
              if (value === undefined) break;
            }
            if (value !== undefined) data.custom[key] = value;
          }
        }
        facade.user_details(data);
      });
    },
    user_details(d) {
      sendEventsForced();
      if (d && typeof d === 'object' && d.custom === undefined) d.custom = {};
      client.users?.set(d);
      client.users?.save();
    },
    uploadUserProfilePicture(imageFile, uploadOpts) {
      return client.users?.uploadUserProfilePicture?.(imageFile, uploadOpts);
    },
    add_log(msg) { return client.crashes?.addBreadcrumb(msg); },
    /**
     * @param {Error|any} err
     * @param {boolean} [nonfatal] - truthy marks a handled (non-fatal) error
     * @param {Record<string, any>} [segments]
     */
    recordError(err, nonfatal, segments) {
      return client.crashes?.report(err, segments, { nonfatal: !!nonfatal });
    },
    log_error(err, segments) { return facade.recordError(err, true, segments); },
    track_errors(segments) { return client.crashes?.enableCrashReporting?.(segments); },
    recordDirectAttribution(cid, cuid) {
      return client.attribution?.recordDirectAttribution?.({ campaign_id: cid, campaign_user: cuid });
    },
    report_conversion(cid, cuid) {
      logger()?.warn?.("report_conversion, deprecated function call! use 'recordDirectAttribution' instead. redirecting now");
      logger()?.code?.('w120');
      facade.recordDirectAttribution(cid, cuid);
    },
    report_trace(trace) { return client.apm?.recordTrace?.(trace); },
    enrollUserToAb(keys) {
      const p = client.abTesting?.enrollIntoABTestsForKeys?.(keys);
      if (p && typeof p.catch === 'function') p.catch(() => { /* logged by the plugin */ });
    },
    /**
     * Legacy positional overloads: `(keys, omit_keys, callback)`, `(keys, callback)`,
     * `(callback)`. The callback receives `(null, configs)` on success and
     * `(err, currentConfigs)` when the fetch is refused or fails.
     */
    fetch_remote_config(keys, omit_keys, callback) {
      let keysFiltered = null;
      let omitFiltered = null;
      let cb = null;
      if (keys) {
        if (!callback && typeof keys === 'function') cb = keys;
        else if (Array.isArray(keys)) keysFiltered = keys;
      }
      if (omit_keys) {
        if (!callback && typeof omit_keys === 'function') cb = omit_keys;
        else if (Array.isArray(omit_keys)) omitFiltered = omit_keys;
      }
      if (!cb && typeof callback === 'function') cb = callback;
      const args = {};
      if (keysFiltered) args.keys = keysFiltered;
      if (omitFiltered) args.omit_keys = omitFiltered;
      const invoke = (err, configs) => {
        if (!cb) return;
        try { cb(err, configs); } catch (e) { logger()?.error?.('fetch_remote_config, callback threw', e); }
      };
      const rc = client.remoteConfig;
      if (!rc || typeof rc.fetch !== 'function') {
        invoke(new Error('remote-config plugin unavailable'), {});
        return;
      }
      rc.fetch(args, (requestResult, error) => {
        invoke(requestResult === 'Success' ? null : new Error(error || 'remote config download failed'), rc.getAll?.() ?? {});
      });
    },
    get_remote_config(key) {
      const all = client.remoteConfig?.getAll?.() ?? {};
      return key !== undefined ? all[key] : all;
    },
    group_features(features) {
      if (!features || typeof features !== 'object') return;
      for (const name of Object.keys(features)) {
        if (consentGroups[name]) continue;
        const v = features[name];
        if (typeof v === 'string') consentGroups[name] = { features: [v], optin: false };
        else if (Array.isArray(v) && v.length) consentGroups[name] = { features: [...v], optin: false };
        // the core knows the group too, so that the consents init option can name it
        if (consentGroups[name] && CONSENT_FEATURES.indexOf(name) === -1) client.createFeatureGroup?.(name, expandConsentInput(name));
      }
    },
    /**
     * Give consent for features or groups. The calls waiting in `Countly.q`
     * run after it, so that the calls made before init get the consent an
     * app gives right after init.
     * @param {string|string[]} f
     */
    add_consent(f) {
      client.giveConsent(expandConsentInput(f, true));
      drainQueue();
    },
    remove_consent(f) {
      if (f === undefined) return;
      client.removeConsent(expandConsentInput(f));
    },
    remove_consent_internal(f) { facade.remove_consent(f); },
    check_consent(f) {
      if (consentGroups[f]) return expandConsentInput(f).every((name) => client.hasConsent(name) === true);
      return client.hasConsent(f) ?? false;
    },
    check_any_consent() { return (client.getConsent?.()?.length ?? 0) > 0; },
    enable_offline_mode() { return client.enableOfflineMode?.(); },
    disable_offline_mode(id) { return client.disableOfflineMode?.(id); },
    attempt_to_send_stored_requests() {
      drainQueue();
      client.events?.flush();
    },
    test_mode_rq(value) { return client.setTestMode?.(value); },
    /**
     * Change the server URL. Queued and later requests go to the new URL.
     * @param {string} url - absolute http or https URL
     */
    change_server_url(url) { client.changeServerUrl?.(url); },
    /**
     * Change the app key: the calls waiting in `Countly.q` run first, then
     * the previous app is closed with its key and the new app is caught up.
     * @param {string} appKey
     */
    change_app_key(appKey) {
      drainQueue();
      client.changeAppKey?.(appKey);
    },
    /** Discard the events and requests waiting to be sent. */
    flush_queues() { client.flushQueues?.(); },
    /** Give every queued request the current app key. */
    replace_all_app_keys_in_queue_with_current_app_key() { client.replaceAllAppKeysInQueueWithCurrentAppKey?.(); },
    /** Remove the queued requests that have another app key than the current one. */
    remove_different_app_keys_from_queue() { client.removeDifferentAppKeysFromQueue?.(); },
    change_id(id, merge) {
      const inTempMode = client.deviceId === TEMPORARY_ID_VALUE;
      if (!merge && !inTempMode) drainQueue();
      client.changeDeviceID(id, { merge: !!merge });
    },
    set_id(id) {
      if (id == null || id === '') return;
      facade.change_id(id, client.deviceIdType === 'sdk-generated');
    },
    get_device_id() { return client.deviceId; },
    get_device_id_type() { return publicDeviceIdType(client.deviceIdType); },
    sdk_name() { return client.config?.sdkName; },
    sdk_version() { return client.config?.sdkVersion; },
    get_available_feedback_widgets(callback) {
      const feedbackApi = client.feedback;
      if (typeof feedbackApi?.getWidgets !== 'function') { if (typeof callback === 'function') callback(null, new Error('feedback plugin unavailable')); return; }
      feedbackApi.getWidgets(undefined, (widgets, error) => {
        if (typeof callback === 'function') callback(error ? null : widgets, error ? new Error(error) : null);
      });
    },
    getFeedbackWidgetData(widget, cb) {
      const feedbackApi = client.feedback;
      if (typeof feedbackApi?.getWidgetData !== 'function') { if (typeof cb === 'function') cb(null, new Error('feedback plugin unavailable')); return; }
      feedbackApi.getWidgetData(widget, (data, error) => {
        if (typeof cb === 'function') cb(error ? null : data, error ? new Error(error) : null);
      });
    },
    present_feedback_widget(w, id, className, seg) { return client.feedback?.present?.(w, id, className, seg); },
    reportFeedbackWidgetManually(widget, widgetData, result) {
      return client.feedback?.reportFeedback?.(widget, widgetData, result);
    },
    recordRatingWidgetWithID(ratingWidget) { return client.starRating?.recordRating?.(ratingWidget); },
    presentRatingWidgetWithID(id) { return client.starRating?.presentRatingWidgetWithID?.(id); },
    initializeRatingWidgets(ids) { return client.starRating?.initializeRatingWidgets?.(ids); },
    enableRatingWidgets(params) { return client.starRating?.enableRatingWidgets?.(params); },
    report_feedback(rw) { return facade.recordRatingWidgetWithID(rw); },
    show_feedback_popup(id) { return facade.presentRatingWidgetWithID(id); },
    initialize_feedback_popups(ids) { return facade.initializeRatingWidgets(ids); },
    enable_feedback(params) { return facade.enableRatingWidgets(params); },
    opt_out() { client.optOut?.(); },
    opt_in() { client.optIn?.(); },
    enable_push_notifications(opts) {
      return client.webPush ? client.webPush.enable(opts) : Promise.resolve({ subscribed: false, reason: 'unsupported' });
    },
    disable_push_notifications(opts) {
      return client.webPush ? client.webPush.disable(opts) : Promise.resolve({ unsubscribed: false, reason: 'unsupported' });
    },
    set_push_notification_listener(listener) { client.webPush?.setListener(listener); },
    record_push_action(messageId, buttonIndex) { client.webPush?.recordAction(messageId, buttonIndex); },
    getViewName() { return hooks.getViewName(); },
    getViewUrl() { return hooks.getViewUrl(); },
    getSearchQuery() { return hooks.getSearchQuery(); },
    serialize(value) { return hooks.serialize(value); },
    deserialize(data) { return hooks.deserialize(data); },
  };
  Object.assign(facade, methods);
  facade.userData = userData;
  Object.defineProperty(facade, 'ignore_visitor', {
    enumerable: true, configurable: true,
    get: () => client.isOptedOut === true || client.config?.ignoreVisitor === true,
  });
  Object.defineProperty(facade, 'remote_config', {
    enumerable: true, configurable: true,
    get: () => remoteConfigSlot?.get?.() ?? false,
    set: (v) => { remoteConfigSlot?.set?.(v); },
  });

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    sdkAddListener(window, 'beforeunload', () => {
      client.events?.flush();
      client.suspendEventFold?.();
    });
    sdkAddListener(window, 'pagehide', () => client._persistQueuesNow?.());
  }

  return facade;
}
