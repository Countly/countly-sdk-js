import { TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC, CONSENT_FEATURES } from '../core/constants.js';
import { numberFrom, jsonValue, jsonValues, eventFrom, ratingFrom } from './values.js';
import { isReferrerUsable } from './utm-referrer.js';
import { LEGACY_HOOK_NAMES, LEGACY_HOOK_DEFAULTS } from './legacy-config.js';
import { sdkAddListener } from '../core/zone-free.js';
import { addInstanceFields } from './instance-fields.js';

/** Legacy `userData.*` operator names. */
export const USER_DATA_OPERATIONS = /* @__PURE__ */ Object.freeze([
  'set', 'set_once', 'unset', 'increment', 'increment_by', 'multiply', 'max', 'min', 'push', 'push_unique', 'pull',
]);

/**
 * Every legacy instance method the facade exposes as an own function. The
 * shim derives the global `Countly.*` delegations from this list, so a method
 * added to the facade becomes reachable on the global object automatically.
 */
export const LEGACY_INSTANCE_METHOD_NAMES = /* @__PURE__ */ Object.freeze([
  'add_event', 'track_event', 'start_event', 'end_event', 'cancel_event',
  'begin_session', 'end_session', 'session_duration', 'track_sessions',
  'track_pageview', 'track_view', 'track_clicks', 'track_scrolls', 'track_links', 'track_forms',
  'collect_from_forms', 'collect_from_facebook',
  'user_details', 'uploadUserProfilePicture',
  'add_log', 'clear_crash_breadcrumbs', 'log_error', 'recordError', 'track_errors',
  'report_conversion', 'recordDirectAttribution', 'report_trace',
  'fetch_remote_config', 'get_remote_config', 'enrollUserToAb',
  'group_features', 'add_consent', 'remove_consent', 'remove_consent_internal', 'check_consent', 'check_any_consent',
  'set_consent', 'add_all_consents', 'remove_all_consents', 'check_all_consents',
  'set_location', 'disable_location_tracking', 'add_custom_network_request_headers',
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

const LOG_LEVELS = /* @__PURE__ */ Object.freeze({ ERROR: 'error', WARNING: 'warn', INFO: 'info', DEBUG: 'debug', VERBOSE: 'verbose' });

/**
 * Write one SDK log line the way the classic `_internals.log(level, message)`
 * did, which page plugins still call with the level as "[INFO]", "[INFO] " or
 * "INFO". An unknown level counts as debug.
 * @param {any} logger
 * @param {string} level
 * @param {string} message
 */
export function logAtLevel(logger, level, message) {
  const name = LOG_LEVELS[String(level).replace(/[^A-Za-z]/g, '').toUpperCase()] || 'debug';
  logger?.[name]?.(message);
}

/**
 * The web SDK's `remoteConfig` tools on the modern remote config and A/B
 * testing plugins: the same names, arguments and callback shapes. The calls
 * of the modern remote config plugin stay reachable through it.
 * @param {any} client - the modern client
 * @param {() => any} logger - gives the client's logger
 * @returns {Record<string, Function>} the legacy remoteConfig namespace
 */
export function createLegacyRemoteConfig(client, logger) {
  let experiments = {};
  return Object.assign(Object.create(client.remoteConfig ?? null), {
    /** @param {string[]} [keys] - the remote config keys of the tests to leave; none for every test */
    exitABTestsForKeys(keys) { client.abTesting?.exitABTestsForKeys(keys); },
    /**
     * @param {Function} callback - called with (requestResult, error, fullValueUpdate, downloadedValues) after every download
     * @returns {Function|undefined} removes the callback again
     */
    registerDownloadCallback(callback) { return client.remoteConfig?.registerDownloadCallback(callback); },
    /** @param {Function} callback - a callback added with registerDownloadCallback */
    removeDownloadCallback(callback) { client.remoteConfig?.removeDownloadCallback(callback); },
    /**
     * Delete every stored remote config value.
     * @returns {Promise<void>|undefined} settles once the values are deleted
     */
    clearAll() { return client.remoteConfig?.clearAll(); },
    /** @param {Function} [callback] - called with the result and the error text */
    testingDownloadVariantInformation(callback) { client.abTesting?.downloadVariantInformation(callback); },
    /**
     * Download the information of every running A/B test, which replaces the
     * stored information before the callback runs.
     * @param {Function} [callback] - called with the result and the error text
     */
    testingDownloadExperimentInformation(callback) {
      if (!client.abTesting) return;
      let outcome = ['Error', null];
      Promise.resolve(client.abTesting.getAllExperimentInfo((result, error) => { outcome = [result, error]; }))
        .then((found) => {
          if (outcome[0] === 'Success' && found instanceof Map) {
            const byId = {};
            for (const [id, experiment] of found) {
              byId[id] = {
                experimentID: id,
                experimentName: experiment.name,
                experimentDescription: experiment.description,
                currentVariant: typeof experiment.currentVariant === 'string' ? experiment.currentVariant : null,
                variants: experiment.variants && typeof experiment.variants === 'object' ? experiment.variants : {},
              };
            }
            experiments = byId;
          }
          if (typeof callback === 'function') callback(outcome[0], outcome[1]);
        })
        .catch((error) => logger()?.error?.(`remoteConfig.testingDownloadExperimentInformation, the callback threw:[${error}]`));
    },
    /**
     * @param {string} key - the remote config key of the test
     * @param {string} variant - the variant name
     * @param {Function} [callback] - called with the result and the error text
     */
    testingEnrollIntoVariant(key, variant, callback) { client.abTesting?.enrollIntoVariant(key, variant, callback); },
    /** @returns {Record<string, string[]>} the downloaded variant names by key */
    testingGetAllVariants() { return client.abTesting ? client.abTesting.getAllVariants() : {}; },
    /**
     * @param {string} key - the remote config key
     * @returns {string[]|null} the downloaded variant names of the key, or null
     */
    testingGetVariantsForKey(key) { return client.abTesting ? client.abTesting.getVariantsForKey(key) : null; },
    /** @returns {Record<string, object>} the downloaded experiment information by experiment ID */
    testingGetAllExperimentInfo() { return JSON.parse(JSON.stringify(experiments)); },
  });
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
  set:          (key, value) => client.users?.setProperty(key, jsonValue(value)),
  set_once:     (key, value) => client.users?.setOnce({ [key]: jsonValue(value) }),
  unset:        (key)        => client.users?.setProperty(key, ''),
  increment:    (key)        => client.users?.inc(key, 1),
  increment_by: (key, n)     => client.users?.inc(key, numberFrom(n)),
  multiply:     (key, n)     => client.users?.mul(key, numberFrom(n)),
  max:          (key, n)     => client.users?.max(key, numberFrom(n)),
  min:          (key, n)     => client.users?.min(key, numberFrom(n)),
  push:         (key, value) => client.users?.push(key, jsonValue(value)),
  push_unique:  (key, value) => client.users?.pushUnique(key, jsonValue(value)),
  pull:         (key, value) => client.users?.pull(key, jsonValue(value)),
});

/**
 * Build the legacy `Countly.*` instance surface as a prototype view over a
 * core client: legacy methods are own properties of the returned object, every
 * core member is inherited, and no member is written to the core client. The
 * client itself inherits from the prototype of `Countly.CountlyClass`, so a
 * call that a page plugin adds there, at any time, is on every instance.
 *
 * @param {object} client - core client (createClient result)
 * @param {Object} [deps]
 * @param {() => void} [deps.drainQueue] - replays the pre-init `Countly.q` buffer
 * @param {boolean} [deps.idle] - true for a page the visitor has not opened yet, where the instance only answers
 * @param {{ get: () => any, set: (v: any) => void }} [deps.remoteConfig] - storage for the legacy `remote_config` flag/callback
 * @param {Record<string, any>} [deps.settings] - the init options, for the data fields
 * @param {object} [deps.classPrototype] - the prototype of `Countly.CountlyClass`
 * @param {{ getValueFromStorage: Function, setValueInStorage: Function, removeValueFromStorage: Function }} [deps.storage]
 *   the classic storage functions of this instance, for its `_internals`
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
  if (deps.classPrototype) Object.setPrototypeOf(client, deps.classPrototype);
  const facade = Object.create(client);
  Object.defineProperty(facade, 'client', { value: client, enumerable: false, configurable: true });

  // An earlier release that the page loads too keeps its listener for the storage, which passes the changes of other
  // tabs on to the instance of the app: releases up to 24.4 call the instance, later ones its _internals. This SDK
  // listens itself.
  const onStorageChange = () => {};
  Object.defineProperty(facade, 'onStorageChange', { value: onStorageChange, enumerable: false, configurable: true });
  if (client._internals) client._internals.onStorageChange = onStorageChange;

  const logger = () => client._internals?.logger;
  const { storage } = deps;
  Object.defineProperty(facade, '_internals', {
    value: Object.assign(Object.create(client._internals ?? null), {
      log(level, message) { logAtLevel(logger(), level, message); },
    }, storage && {
      store: storage.setValueInStorage,
      getValueFromStorage: storage.getValueFromStorage,
      setValueInStorage: storage.setValueInStorage,
      removeValueFromStorage: storage.removeValueFromStorage,
    }),
    enumerable: false,
    configurable: true,
  });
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

  /**
   * Log a call that has a successor, and count it for the health check.
   * @param {string} name
   * @param {string} successor
   */
  const deprecated = (name, successor) => {
    logger()?.warn?.(`${name}, deprecated function call! use '${successor}' instead`);
    logger()?.code?.('w120');
  };

  const methods = {
    add_event(e) {
      drainQueue();
      client.events?.track(eventFrom(e));
    },
    track_event(e) { facade.add_event(e); },
    start_event(key) {
      client.events?.startEvent?.(key);
    },
    end_event(e) {
      const ev = typeof e === 'string' ? { key: e } : eventFrom(e);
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
      if (typeof window === 'undefined') {
        logger()?.warn?.('track_sessions, there is no page here, as in a web worker, so no session is tracked; begin_session begins one');
        return;
      }
      client.sessions?._startAutomatic?.();
      if (unloadAttached || typeof window.addEventListener !== 'function') return;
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
              client.views?._leavePage();
              return;
            }
          } catch (ex) {
            logger()?.error?.('track_pageview, problem with ignore list item: ' + ignoreList[i], ex);
          }
        }
      }
      const segments = jsonValues({ ...(segs || {}) });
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
    /** The details wait with the other pending changes for the next save: userData.save, an event, the heartbeat or the end of the page. */
    user_details(d) {
      drainQueue();
      if (d && typeof d === 'object') d.custom = d.custom === undefined ? {} : jsonValues(d.custom);
      client.users?.set(d);
    },
    uploadUserProfilePicture(imageFile, uploadOpts) {
      return client.users?.uploadUserProfilePicture?.(imageFile, uploadOpts);
    },
    add_log(msg) { return client.crashes?.addBreadcrumb(msg); },
    /** Remove the breadcrumbs recorded so far, so that the next error report starts with an empty trail. */
    clear_crash_breadcrumbs() { client.crashes?.clearCrashBreadcrumbs(); },
    /**
     * Replace the location values; a call with a value turns location back
     * on after disable_location_tracking. Ignored while the server turns
     * location tracking off.
     * @param {string|null} [countryCode] - two-letter ISO 3166-1 country code
     * @param {string|null} [city] - city, given together with its country
     * @param {string|null} [gpsCoordinates] - "latitude,longitude"
     * @param {string|null} [ipAddress] - IPv4 or IPv6 address
     */
    set_location(countryCode, city, gpsCoordinates, ipAddress) {
      client.location?.setLocation(countryCode, city, gpsCoordinates, ipAddress);
    },
    /**
     * Turn location off until set_location is called with a value: clear the
     * values and send a location erase request, unless the server keeps
     * location tracking on.
     */
    disable_location_tracking() { client.location?.disableLocation(); },
    /**
     * Add HTTP headers to every request sent from now on, also to the queued
     * requests. Header values are never logged.
     * @param {Record<string, string>} headers - header names and their text values
     */
    add_custom_network_request_headers(headers) { client.addCustomNetworkRequestHeaders?.(headers); },
    /**
     * @param {Error|any} err
     * @param {boolean} [nonfatal] - truthy marks a handled (non-fatal) error
     * @param {Record<string, any>} [segments]
     */
    recordError(err, nonfatal, segments) {
      return client.crashes?.report(err, jsonValues(segments), { nonfatal: !!nonfatal });
    },
    log_error(err, segments) { return facade.recordError(err, true, segments); },
    track_errors(segments) { return client.crashes?.enableCrashReporting?.(jsonValues(segments)); },
    recordDirectAttribution(cid, cuid) {
      return client.attribution?.recordDirectAttribution?.({ campaign_id: cid, campaign_user: cuid });
    },
    report_conversion(cid, cuid) {
      deprecated('report_conversion', 'recordDirectAttribution');
      facade.recordDirectAttribution(cid, cuid);
    },
    report_trace(trace) { return client.apm?.recordTrace?.(trace); },
    enrollUserToAb(keys) {
      const p = client.abTesting?.enrollIntoABTestsForKeys?.(keys);
      if (p && typeof p.catch === 'function') p.catch(() => { /* logged by the plugin */ });
    },
    /**
     * Legacy positional overloads: `(keys, omit_keys, callback)`, `(keys, callback)`,
     * `(callback)`. The callback receives `(false, configs)` on success and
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
        invoke(requestResult === 'Success' ? false : new Error(error || 'remote config download failed'), rc.getAll?.() ?? {});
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
      }
      // the core knows the groups too, so that the consents init option can name them; a group can contain a later one
      for (const name of Object.keys(features)) {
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
      const features = consentGroups[f] ? expandConsentInput(f).filter((name) => CONSENT_FEATURES.indexOf(name) !== -1) : [];
      return features.length ? features.every((name) => client.hasConsent(name) === true) : client.hasConsent(f) ?? false;
    },
    check_any_consent() { return (client.getConsent?.()?.length ?? 0) > 0; },
    /**
     * Give the consent of the features or groups with true and remove it
     * with false, as add_consent and remove_consent do. A consent value that
     * is not true or false is ignored with a warning.
     * @param {string|string[]} f
     * @param {boolean} given
     */
    set_consent(f, given) {
      if (typeof given !== 'boolean') {
        logger()?.warn?.(`set_consent, the consent value must be true or false; the call is ignored:[${given}]`);
        logger()?.code?.('w700');
        return;
      }
      if (given) facade.add_consent(f);
      else facade.remove_consent(f);
    },
    /** Give the consent of every feature, as add_consent does. */
    add_all_consents() {
      client.giveAllConsents?.();
      drainQueue();
    },
    /** Remove the consent of every feature, as remove_consent does. */
    remove_all_consents() { client.removeAllConsents?.(); },
    /** Log whether consent is required and the consent of every feature; it changes nothing. */
    check_all_consents() { client.checkAllConsents?.(); },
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
      if (id == null || id === '') {
        logger()?.warn?.('set_id, the device ID must be a non-empty string; the call is ignored');
        logger()?.code?.('w601');
        return;
      }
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
      return client.feedback?.reportFeedback?.(widget, widgetData, ratingFrom(result));
    },
    recordRatingWidgetWithID(ratingWidget) { return client.starRating?.recordRating?.(ratingFrom(ratingWidget)); },
    presentRatingWidgetWithID(id) { return client.starRating?.presentRatingWidgetWithID?.(id); },
    initializeRatingWidgets(ids) { return client.starRating?.initializeRatingWidgets?.(ids); },
    enableRatingWidgets(params) { return client.starRating?.enableRatingWidgets?.(params); },
    report_feedback(rw) {
      deprecated('report_feedback', 'recordRatingWidgetWithID');
      return facade.recordRatingWidgetWithID(rw);
    },
    show_feedback_popup(id) {
      deprecated('show_feedback_popup', 'presentRatingWidgetWithID');
      return facade.presentRatingWidgetWithID(id);
    },
    initialize_feedback_popups(ids) {
      deprecated('initialize_feedback_popups', 'initializeRatingWidgets');
      return facade.initializeRatingWidgets(ids);
    },
    enable_feedback(params) {
      deprecated('enable_feedback', 'enableRatingWidgets');
      return facade.enableRatingWidgets(params);
    },
    opt_out() {
      deprecated('opt_out', 'consent');
      client.optOut?.();
    },
    opt_in() {
      deprecated('opt_in', 'consent');
      client.optIn?.();
    },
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
  addInstanceFields(facade, client, deps.settings);
  facade.userData = userData;
  // the web SDK's remoteConfig tools, in place of the modern remoteConfig the facade would get from the client
  Object.defineProperty(facade, 'remoteConfig', {
    value: createLegacyRemoteConfig(client, logger), enumerable: true, configurable: true, writable: true,
  });
  Object.defineProperty(facade, 'ignore_visitor', {
    enumerable: true, configurable: true,
    get: () => client.isOptedOut === true || client.config?.ignoreVisitor === true,
  });
  Object.defineProperty(facade, 'remote_config', {
    enumerable: true, configurable: true,
    get: () => remoteConfigSlot?.get?.() ?? false,
    set: (v) => { remoteConfigSlot?.set?.(v); },
  });

  if (deps.idle !== true && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    sdkAddListener(window, 'beforeunload', () => {
      client.events?.flush();
      client.suspendEventFold?.();
    });
    sdkAddListener(window, 'pagehide', () => client._persistQueuesNow?.());
  }

  return facade;
}
