import { isResponseValidStrict, isResponseValidBroad } from '../core/request-builder.js';
import { BusEvent, DEVICE_ID_TYPE_TO_NUMERIC, CONSENT_FEATURES } from '../core/constants.js';
import {
  PRE_INIT_VALUES as VALUES_BEFORE_INIT, PRE_INIT_CALL_LIMIT, NOT_KEPT, preInitCalls, isPreInitStandIn, callsWaitForInit, notRunResult, waitingResult,
} from './pre-init.js';
import { createLegacyStorage } from './storage.js';
import { randomUUID, secureRandom21 } from '../core/runtime-uuid.js';
import { readAsLink } from './server-url.js';
import { isReferrerUsable } from './utm-referrer.js';
import {
  createLegacyInstance,
  logAtLevel,
  LEGACY_INSTANCE_METHOD_NAMES,
  USER_DATA_OPERATIONS,
} from './instance.js';
import { loadPerformanceScripts } from './performance-scripts.js';
import { addGlobalFields } from './instance-fields.js';
import { LEGACY_HOOK_NAMES, LEGACY_HOOK_DEFAULTS, readGlobalConfig, isCustomCodec } from './legacy-config.js';
import { stripTrailingSlash } from '../adapters/shared/url-parts.js';
import { earlierRelease } from './pre-init.js';
import { coordinateTabs } from '../adapters/browser/tab-coordination.js';
import { getGlobal } from '../core/global.js';
import { formatLogLine } from '../core/logger.js';
import { PRE_INIT_QUEUED_FUNCTIONS } from './pre-init.js';
import { DeviceIdType } from '../core/constants.js';
import { sdkSetInterval, sdkClearInterval } from '../core/zone-free.js';

const instancesByAppKey = (instances) => {
  const out = {};
  for (const [appKey, instance] of instances) out[appKey] = instance;
  return out;
};

/** The consent calls that run ahead of the other calls made before init. */
const CONSENT_CALL_NAMES = [
  'group_features', 'add_consent', 'remove_consent', 'set_consent', 'add_all_consents', 'remove_all_consents', 'giveConsent', 'removeConsent',
];

// Maps legacy snake_case init keys → modern core config. `undefined` = strip
// the key (handled elsewhere or not forwarded to core).
export const CONFIG_FIELD_MAP = {
  app_key: 'appKey', url: 'url', device_id: 'deviceId', app_version: 'appVersion',
  debug: undefined,                          // → enableConsoleLogging + logLevel (translate loop)
  require_consent: 'requireConsent', consents: 'consent', give_all_consents: 'giveAllConsents', enable_temp_consent_mode: 'enableTempConsentMode',
  max_events: 'maxEventBatchSize', queue_size: 'maxQueueSize',
  interval: 'heartbeatMs', force_post: 'forcePost',
  sdk_name: 'sdkName', sdk_version: 'sdkVersion',
  metrics: 'metricOverride',                 // metric-override object (caller values win)
  behavior_settings: 'behaviorSettings',
  disable_sdk_behavior_settings_updates: 'disableSBSUpdates',
  enable_orientation_tracking: undefined,    // inverted → disableOrientationTracking (translate loop)
  enable_automatic_view_tracking: 'enableAutomaticViewTracking',
  automatic_view_tracking_mode: 'automaticViewTrackingMode',
  automatic_view_tracking_exclusions: 'automaticViewTrackingExclusions',
  heatmap_whitelist: 'heatmapWhitelist',     // trusted origins for the recorder-preview security gate
  onload: undefined,                         // ready-callbacks; bridged onto client.ready in init()
  crash_filter_callback: 'legacyCrashFilter',
  max_key_length: 'maxKeyLength',
  max_value_size: 'maxValueSize',
  max_segmentation_values: 'maxSegmentationValues',
  max_breadcrumb_count: 'maxBreadcrumbCount',
  max_stack_trace_lines_per_thread: 'maxStackTraceLinesPerThread',
  max_stack_trace_line_length: 'maxStackTraceLineLength',
  content_zone_timer_interval: 'contentZoneTimerInterval',
  allowed_link_schemes: 'allowedLinkSchemes',
  content_url_handler: 'contentUrlHandler',
  content_theme: 'contentTheme',
  global_content_segmentation: 'globalContentSegmentation',
  global_content_callback: 'globalContentCallback',
  content_reload_on_stall: 'contentReloadOnStall',
  content_reload_on_stall_timeout: 'contentReloadOnStallTimeout',
  content_disable_rotation: 'contentDisableRotation',
  disable_web_view: 'disableWebView',
  push_vapid_public_key: 'pushVapidPublicKey',
  push_service_worker_path: 'pushServiceWorkerPath',
  push_service_worker_scope: 'pushServiceWorkerScope',
  push_service_worker_registration: 'pushServiceWorkerRegistration',
  push_auto_register: 'pushAutoRegister',
  push_subscribe_timeout: 'pushSubscribeTimeout',
  push_notification_listener: 'pushNotificationListener',
  // test_mode: queue held but direct reqs (health-check/server-config) still fire.
  // offline_mode: also suppresses direct reqs. Two distinct core flags.
  test_mode: 'testMode',
  offline_mode: 'offlineMode',
  test_mode_eq: 'testModeEq',                // event queue not folded by the periodic heartbeat
  test_mode_time: 'testModeTime',            // epoch overriding every request timestamp (backoff spec)
  disable_backoff_mechanism: 'disableBackoff', // wins over SBS `bom`
  disable_health_check: 'disableHealthCheck',
  enable_request_compression: 'enableRequestCompression',
  disable_auto_content_triggers: 'disableAutoContentTriggers',
  session_update: 'sessionUpdateSeconds',
  use_session_cookie: 'useSessionCookie',
  session_cookie_timeout: 'sessionCookieTimeout',
  inactivity_time: 'inactivityTime',
  track_domains: 'trackDomains',    // unforced end_session extends instead of ending
  track_form_values: 'trackFormValues',
  clear_stored_id: 'clearStoredID',          // device-id rehydrate clear branch
  fake_request_handler: 'fakeRequestHandler', // test transport interceptor (legacy entry's fakeableTransport)
  use_explicit_rc_api: 'useExplicitRcApi',
  rc_automatic_optin_for_ab: 'enrollABonRCDownload',
  remote_config: undefined,                  // RC auto-fetch cb; lives on the legacy instance, not core cfg
  ignore_referrers: 'ignoreReferrers',       // referrer blocklist read by the views/metrics plugins
  ignore_prefetch: 'ignorePrefetch',
  ignore_bots: 'botDetection',               // value-compatible; buildClient consumes it (src/legacy/index.js)
  ignore_visitor: 'initialOptOut',           // legacy soft opt-out flag; opt_in() lifts it
  disable_location: 'disableLocation',
  // Legacy location keys → the `location` config object in translateConfig (location is the GPS text).
  country_code: undefined,
  city: undefined,
  ip_address: undefined,
  location: undefined,
  request_drop_age_hours: 'maxRequestAgeHours',
  request_timeout_duration: undefined,       // seconds → requestTimeoutMs (translate loop)
  user_properties: 'userProperties',
  max_value_size_picture: undefined,         // → maxPictureSize of the users plugin (translate loop)
  manual_session_control: undefined,         // false → automatic sessions from init (init)
};

// Shim-only tick interval: replays Countly.q (the pre-init async buffer the core
// heartbeat ignores). 500 ms keeps it under async_queue's cy.wait(1500).
const SHIM_HEARTBEAT_MS = 500;

// Map a stored queue envelope ({ payload, ... }) to the flat legacy WIRE shape
// the legacy specs expect (payload lifted to top level, object fields JSON-
// stringified, app_key stamped) for `_internals.getLocalQueues()`.
const WIRE_STRING_FIELDS = ['events', 'user_details', 'crash', 'metrics', 'consent'];

/**
 * Request parameters in the Web SDK's wire shape, as its test hooks
 * (fake_request_handler, testingGetRequests) received them: nested values as
 * JSON text.
 * @param {Record<string, any>} payload
 * @returns {Record<string, any>}
 */
export const toWireParams = (payload) => {
  const params = { ...payload };
  for (const k of WIRE_STRING_FIELDS) {
    if (params[k] !== undefined && typeof params[k] !== 'string') {
      params[k] = JSON.stringify(params[k]);
    }
  }
  return params;
};

const toWireShape = (envelope, appKey) => {
  if (!envelope || typeof envelope !== 'object') return envelope;
  const params = toWireParams((envelope.payload && typeof envelope.payload === 'object')
    ? envelope.payload
    : envelope);
  if (params.app_key === undefined && appKey !== undefined) params.app_key = appKey;
  if (envelope.upload && typeof envelope.upload === 'object') {
    params.__imageUpload = true;
    params.imageData = envelope.upload.base64;
    params.imageName = envelope.upload.name;
    params.imageType = envelope.upload.type;
  }
  return params;
};

/**
 * @param {Object} opts
 * @param {(init: Record<string, any>, hooks: { remoteConfigEnabled: () => boolean, remoteConfigCallback: () => Function | null }) => any} opts.buildClient
 *   factory that constructs a core client; `hooks` read the legacy `remote_config`
 *   flag/callback live from the instance so the entry can gate its auto-fetch
 * @param {Object} [opts.userAgent] - browser UA helpers for Countly._internals (browser build only)
 * @param {boolean} [opts.keepsCalls] - whether a call made before init waits for init; by default it does in a
 *   page or a web worker, and is ignored elsewhere, for example where a server renders the pages
 * @param {{ isPrerendering: () => boolean, onceOpened: (run: () => void) => (() => void) }} [opts.prerender]
 *   for pages that the browser prepares in advance: whether the visitor has not opened this page yet, and a way to run
 *   something once they do
 */
export function wireLegacyShim({ buildClient, userAgent, keepsCalls, prerender }) {
  const callsWait = typeof keepsCalls === 'boolean' ? keepsCalls : callsWaitForInit();
  /** The app keys of the instances that wait for the visitor to open the page. */
  const waiting = new Set();
  /** An instance that starts now that its page is opened: { instance, deviceId }, or null. */
  let starting = null;
  let openedAt = 0;
  /** @type {Map<string, any>} */
  const instances = new Map();
  /** @type {Map<string, { fn: Function | null }>} the log_listener of each instance, emptied at halt */
  const logListenerBoxes = new Map();
  let defaultInstance = null;

  /** The classic storage functions of the default instance, for `Countly._internals`. */
  let defaultStorage = createLegacyStorage();

  /**
   * The class of the instances, as page plugins know it from the web SDK:
   * what they add to its prototype is on every instance.
   * @param {Record<string, any>} [config] - the init options
   */
  const CountlyClass = function CountlyClass(config) { return Countly.init(config); };

  let performanceScriptsRequested = false;
  /** The hooks an init option replaced on the global object, given back at halt. */
  const replacedHooks = {};

  /**
   * Give the global object the calls that page plugins added to the class of
   * the instances, as the web SDK copies them there at init.
   */
  const exposePluginCalls = () => {
    for (const name in CountlyClass.prototype) {
      if (!(name in Countly)) Countly[name] = CountlyClass.prototype[name];
    }
  };

  /**
   * Run callbacks that wait for the SDK.
   * @param {any[]} callbacks
   * @param {any} instance
   */
  const runOnload = (callbacks, instance) => {
    for (const callback of callbacks) {
      if (typeof callback !== 'function') continue;
      try { callback(instance); } catch (error) {
        instance._internals?.logger?.error?.(`init, a Countly.onload callback threw an error:[${error}]`);
      }
    }
  };

  const translateConfig = (legacyCfg) => {
    const out = {};
    for (const [k, v] of Object.entries(legacyCfg)) {
      if (v === undefined) continue;
      if (k === 'storage') {
        if ((v && typeof v === 'object') || typeof v === 'string') out.storage = v;
        continue;
      }
      if (k === 'debug') {
        if (v === true) {
          out.enableConsoleLogging = true;
          // eslint-disable-next-line no-undefined
          if (out.logLevel === undefined) out.logLevel = 'verbose';
        } else {
          out.enableConsoleLogging = false;
        }
        continue;
      }
      const mapped = CONFIG_FIELD_MAP[k];
      if (mapped === undefined && !(k in CONFIG_FIELD_MAP)) { out[k] = v; continue; }
      if (mapped) out[mapped] = v;
    }
    const loc = {};
    if (legacyCfg && typeof legacyCfg.country_code === 'string' && legacyCfg.country_code.length) loc.country = legacyCfg.country_code;
    if (legacyCfg && typeof legacyCfg.city === 'string' && legacyCfg.city.length) loc.city = legacyCfg.city;
    if (legacyCfg && typeof legacyCfg.ip_address === 'string' && legacyCfg.ip_address.length) loc.ip = legacyCfg.ip_address;
    if (legacyCfg && typeof legacyCfg.location === 'string' && legacyCfg.location.length) loc.gps = legacyCfg.location;
    if (Object.keys(loc).length) {
      const base = (out.location && typeof out.location === 'object') ? out.location : {};
      out.location = { ...base, ...loc };
    }
    const url = readAsLink(out.url);
    if (url !== out.url) {
      if (out.url.trim().charAt(0) !== '/') {
        const warning = `initialize, the server url does not start with "https://", "http://" or "/", so it is used as a path of this page:[${url}]`;
        out.startupWarnings = (Array.isArray(out.startupWarnings) ? out.startupWarnings : []).concat([warning]);
      }
      out.url = url;
    }
    if (legacyCfg && legacyCfg.enable_orientation_tracking !== undefined) {
      out.disableOrientationTracking = !legacyCfg.enable_orientation_tracking;
    }
    if (legacyCfg && legacyCfg.fail_timeout !== undefined) {
      delete out.fail_timeout;
      out.failTimeoutMs = typeof legacyCfg.fail_timeout === 'number' ? legacyCfg.fail_timeout * 1000 : legacyCfg.fail_timeout;
    }
    if (legacyCfg && legacyCfg.request_timeout_duration !== undefined) {
      out.requestTimeoutMs = typeof legacyCfg.request_timeout_duration === 'number' ? legacyCfg.request_timeout_duration * 1000 : legacyCfg.request_timeout_duration;
    }
    if (legacyCfg && legacyCfg.max_value_size_picture !== undefined) {
      const size = legacyCfg.max_value_size_picture;
      if (Number.isInteger(size) && size >= 1) out.maxPictureSize = size;
      else {
        const warning = { message: `initialize, max_value_size_picture must be a whole number of at least 1, using 4096 instead of:[${String(size)}]`, code: 'w121' };
        out.startupWarnings = (Array.isArray(out.startupWarnings) ? out.startupWarnings : []).concat([warning]);
      }
    }
    return out;
  };

  let replaying = false;
  let draining = false;

  let shimHeartbeatTimer = null;

  const stopShimHeartbeat = () => {
    if (shimHeartbeatTimer !== null) {
      sdkClearInterval(shimHeartbeatTimer);
      shimHeartbeatTimer = null;
    }
  };

  const shimHeartbeatTick = () => {
    // a page or a plugin can add a callback also after init
    if (defaultInstance && Array.isArray(Countly.onload)) runOnload(Countly.onload.splice(0), defaultInstance);
    try {
      Countly._internals.processAsyncQueue();
    } catch { /* a periodic tick must never throw */ }
  };

  const startShimHeartbeat = () => {
    if (shimHeartbeatTimer !== null) return;
    if (typeof setInterval !== 'function') return;
    // the first one runs right after init, for the calls that the page pushes next to it; the calls that would need a
    // consent stay for the next one, as a page often gives it a moment later
    shimHeartbeatTimer = sdkSetInterval(() => {
      sdkClearInterval(shimHeartbeatTimer);
      shimHeartbeatTimer = sdkSetInterval(shimHeartbeatTick, SHIM_HEARTBEAT_MS);
      if (defaultInstance?.check_any_consent() === false) runQueuedConsentCalls();
      if (defaultInstance?.check_any_consent() !== false) shimHeartbeatTick();
    }, 1);
  };

  const existing = getGlobal().Countly;
  if (earlierRelease(existing) === 'loaded') {
    // what the page gave it stays, its functions are replaced
    for (const name of ['init', 'halt', '_internals', 'content', 'feedback', 'remoteConfig', 'userData', ...LEGACY_HOOK_NAMES, ...LEGACY_INSTANCE_METHOD_NAMES]) delete existing[name];
  }
  const reuseExisting = !!existing && typeof existing === 'object'
    && (typeof existing.init !== 'function' || isPreInitStandIn(existing.init));
  // The page's own snippet object is kept and completed in place (legacy
  // `global.Countly = global.Countly || {}`), so references taken before the
  // script loaded and settings assigned onto it stay valid. The object the
  // loader made is completed the same way: its stand-in functions are replaced.
  const Countly = reuseExisting ? existing : {};
  Object.defineProperty(Countly, 'clySdk', { value: true, configurable: true });
  const preInit = preInitCalls(Countly);
  if (!Array.isArray(Countly.q)) Countly.q = [];
  if (!Array.isArray(Countly.onload)) Countly.onload = [];
  if (Countly.noHeartBeat !== true) Countly.noHeartBeat = false;
  for (const hook of LEGACY_HOOK_NAMES) {
    if (typeof Countly[hook] !== 'function' || isPreInitStandIn(Countly[hook])) Countly[hook] = LEGACY_HOOK_DEFAULTS[hook];
  }
  let snippetIgnoreVisitor = Countly.ignore_visitor === true;
  const showInstanceFields = addGlobalFields(Countly, () => defaultInstance);

  /**
   * Run a global call on the default instance, or keep it in Countly.q until
   * the next init when there is none (before init, or after halt).
   * @param {string} name - the Countly.q method name
   * @param {any[]} args
   * @param {(instance: any) => any} run
   * @returns {any}
   */
  const onDefault = (name, args, run) => {
    if (defaultInstance) return run(defaultInstance);
    return keepCall(name, args);
  };

  /**
   * Keep a call made before init (or after halt) in Countly.q, with the time
   * it was made, which the events it records carry. At most
   * PRE_INIT_CALL_LIMIT such calls wait; where calls don't wait for init, the
   * call is ignored.
   * @param {string} name - the Countly.q method name
   * @param {any[]} args
   * @returns {Promise<any>|undefined} for a function that gives a promise, one that settles once the call ran
   */
  const keepCall = (name, args) => {
    if (!callsWait) return notRunResult(name, NOT_KEPT.noInit);
    if (preInit.kept >= PRE_INIT_CALL_LIMIT) {
      preInit.ignored++;
      return notRunResult(name, NOT_KEPT.tooMany);
    }
    preInit.kept++;
    const { result, settle } = waitingResult(name);
    const call = [name, ...args];
    Object.defineProperty(call, 'clyCalledAt', { value: Date.now() });
    Object.defineProperty(call, 'clySettle', { value: settle });
    Countly.q.push(call);
    return result;
  };

  /**
   * Let the calls made on an instance wait in Countly.q, as calls made before
   * init do, while its page is only prepared. Its other members work.
   * @param {Record<string, any>} instance
   * @param {string} appKey
   */
  const holdCalls = (instance, appKey) => {
    for (const name of PRE_INIT_QUEUED_FUNCTIONS) {
      const [group, method] = name.split('.');
      const owner = method ? instance[group] : instance;
      if (typeof owner?.[method ?? group] !== 'function') continue;
      owner[method ?? group] = (...args) => {
        const started = waiting.has(appKey) ? null : instances.get(appKey);
        // a page can keep the function: it runs on the instance once that has started
        if (started) return method ? started[group][method](...args) : started[group](...args);
        const kept = Countly.q.length;
        const result = keepCall(name, args);
        if (Countly.q.length > kept) Countly.q[kept].unshift(appKey);
        return result;
      };
    }
  };

  /**
   * Start an instance once the visitor opens a page that the browser only
   * prepares in advance. Until then the page has the instance with everything
   * it can read, and its calls wait; they count from the moment the page is
   * opened. The page keeps the instance it got.
   * @param {any} cfg - the options given to init
   * @param {string} appKey
   * @param {Record<string, any>} instance
   * @param {any} client - the idle client of the instance
   * @returns {Record<string, any>} the instance
   */
  const startOnceOpened = (cfg, appKey, instance, client) => {
    holdCalls(instance, appKey);
    instances.set(appKey, instance);
    if (!defaultInstance) defaultInstance = instance;
    Countly.i = instancesByAppKey(instances);
    const stop = prerender.onceOpened(() => {
      waiting.delete(appKey);
      instances.delete(appKey);
      if (defaultInstance === instance) defaultInstance = null;
      openedAt = Date.now();
      starting = { instance, deviceId: client.deviceIdType === DeviceIdType.SDK_GENERATED ? client.deviceId : undefined };
      Promise.resolve(client.destroy()).catch(() => { /* it did nothing that has to end */ });
      try { Countly.init(cfg); } finally { starting = null; }
    });
    waiting.add(appKey);
    client.on?.(BusEvent.HALT, () => {
      stop();
      waiting.delete(appKey);
      instances.delete(appKey);
      if (defaultInstance === instance) defaultInstance = null;
      Countly.i = instancesByAppKey(instances);
    });
    return instance;
  };

  /**
   * Whether consent is required for an instance at the end of its init.
   * @param {Record<string, any>} init - the translated config
   * @param {any} client
   * @returns {boolean}
   */
  const consentRequiredAtInit = (init, client) => init.requireConsent === true
    || client?._internals?.behaviorSettings?.get?.('cr') === true;

  /**
   * Run the consent calls waiting in Countly.q ahead of the other calls
   * there, so that the consent an app gave before init applies to every call
   * it made before init. Countly.q stays the same array.
   */
  const runQueuedConsentCalls = () => {
    const others = [];
    for (const item of Countly.q.splice(0)) {
      const name = Array.isArray(item) ? item[0] : (typeof item === 'function' ? item.clyName : undefined);
      if (CONSENT_CALL_NAMES.indexOf(name) === -1) others.push(item);
      else dispatchQueueItem(item);
    }
    Countly.q.push(...others);
  };

  Object.assign(Countly, {
    features: [...CONSENT_FEATURES].sort(),
    CountlyClass,
    DeviceIdType: Object.freeze({
      DEVELOPER_SUPPLIED: 0,
      SDK_GENERATED:      1,
      TEMPORARY_ID:       2,
      URL_PROVIDED:       3,
    }),
    /**
     * Start an instance. With a non-empty options object the object is the
     * whole configuration; without one, every legacy setting is read from
     * `Countly.<key>`, the way the classic async snippet configures the SDK.
     * Pre-init callers push ['method_name', arg1, arg2, ...] into Countly.q.
     * With `Countly.loadAPMScriptsAsync` set, the first call loads the
     * performance scripts and starts the instance after them.
     */
    init(cfg) {
      if (Countly.loadAPMScriptsAsync && !performanceScriptsRequested && typeof document !== 'undefined') {
        performanceScriptsRequested = true;
        loadPerformanceScripts(Countly, (loaded) => {
          const started = Countly.init(cfg);
          if (!loaded) started?._internals?.logger?.warn?.('init, the performance scripts did not load within 1.5 seconds; the SDK starts without them');
        });
        return undefined;
      }
      exposePluginCalls();
      const explicit = !!cfg && typeof cfg === 'object' && Object.keys(cfg).length > 0;
      const source = explicit ? { ...cfg } : readGlobalConfig(Countly);
      if (source.app_key === undefined && Countly.app_key != null) source.app_key = Countly.app_key;
      if (source.url === undefined && Countly.url != null) source.url = Countly.url;
      const hookFns = {};
      for (const hook of LEGACY_HOOK_NAMES) {
        const fn = typeof source[hook] === 'function' ? source[hook] : Countly[hook];
        if (typeof fn === 'function') { hookFns[hook] = fn; source[hook] = fn; }
      }
      const init = translateConfig(source);
      const running = instances.get(init.appKey);
      if (running) {
        running._internals?.logger?.warn?.(`init, an instance for app_key:[${init.appKey}] is already initialized; the second init is ignored`);
        running._internals?.logger?.code?.('w110');
        return running;
      }
      const idle = init.ignorePrefetch !== false && prerender?.isPrerendering() === true;
      if (idle) init.waitsForVisitor = true;
      if (starting?.deviceId) init.shownDeviceId = starting.deviceId;
      const logListener = source.log_listener;
      delete init.log_listener;
      if (typeof logListener === 'function') {
        const box = { fn: logListener };
        logListenerBoxes.set(init.appKey, box);
        init.logLevel = 'verbose';
        init.logger = (text, level, data, appKey, moduleTag) => {
          if (box.fn) box.fn(formatLogLine(text, data, moduleTag, instances.size > 1 ? appKey : null), level === 'warn' ? 'warning' : level);
        };
      } else if (logListener !== undefined && logListener !== null) {
        init.startupWarnings = [...(Array.isArray(init.startupWarnings) ? init.startupWarnings : []), 'initialize, log_listener must be a function; it is ignored'];
      }
      if (Countly.noHeartBeat === true) init.disableHeartbeat = true;
      if (source.manual_session_control === true) init.sessionsLeftToSite = true;
      if (init.isGlobal === undefined) init.isGlobal = () => instances.size <= 1;
      const remoteConfigSlot = { value: source.remote_config || false };
      const storage = createLegacyStorage();
      storage.configure({
        appKey: init.appKey,
        namespace: source.namespace,
        mode: source.storage,
        serialize: hookFns.serialize,
        deserialize: hookFns.deserialize,
      });
      const hooks = {
        storage,
        remoteConfigEnabled: () => !!remoteConfigSlot.value,
        remoteConfigCallback: () => (typeof remoteConfigSlot.value === 'function' ? remoteConfigSlot.value : null),
      };
      const client = buildClient(init, hooks);
      const keyPrefix = `${typeof source.namespace === 'string' && source.namespace ? `${stripTrailingSlash(source.namespace)}/` : ''}${init.appKey}/`;
      if (!idle) coordinateTabs(client, (name) => keyPrefix + name, isCustomCodec(hookFns.serialize, hookFns.deserialize) ? {
        decode: (value) => {
          try { return hookFns.deserialize(value); } catch { return value; }
        },
      } : {});
      if (userAgent && typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.setAttribute('data-countly-useragent', userAgent.currentUserAgentString());
      }
      const refreshesDefault = !defaultInstance || defaultInstance.appKey === init.appKey;
      let instance = createLegacyInstance(client, {
        idle,
        drainQueue: () => Countly._internals.processAsyncQueue(),
        remoteConfig: {
          get: () => remoteConfigSlot.value,
          set: (v) => { remoteConfigSlot.value = v; },
        },
        hooks: hookFns,
        settings: source,
        classPrototype: CountlyClass.prototype,
        storage,
      });
      if (idle) return startOnceOpened(cfg, init.appKey, instance, client);
      if (starting) instance = Object.setPrototypeOf(Object.defineProperties(starting.instance, Object.getOwnPropertyDescriptors(instance)), client);
      instances.set(init.appKey, instance);
      client.on?.(BusEvent.HALT, () => {
        if (instances.get(init.appKey) !== instance) return;
        instances.delete(init.appKey);
        const box = logListenerBoxes.get(init.appKey);
        if (box) box.fn = null;
        logListenerBoxes.delete(init.appKey);
        if (defaultInstance === instance) defaultInstance = null;
        if (!instances.size) stopShimHeartbeat();
        Countly.i = instancesByAppKey(instances);
      });
      if (refreshesDefault) {
        defaultInstance = instance;
        defaultStorage = storage;
        showInstanceFields();
        for (const hook of Object.keys(hookFns)) {
          if (Countly[hook] === hookFns[hook]) continue;
          if (!(hook in replacedHooks)) replacedHooks[hook] = Countly[hook];
          Countly[hook] = hookFns[hook];
        }
        client.on?.(BusEvent.DESTROY, stopShimHeartbeat);
      }
      if (Array.isArray(source.onload) && source.onload !== Countly.onload) runOnload(source.onload.slice(), instance);
      if (Array.isArray(Countly.onload)) runOnload(Countly.onload.splice(0), instance);
      // the callbacks can add calls too
      exposePluginCalls();
      // as on the web SDK, the automatic session begins before the calls made before init run
      if (source.manual_session_control === false) instance.track_sessions();
      if (replaying) {
        Countly.i = instancesByAppKey(instances);
        return instance;
      }
      replaying = true;
      const wasDraining = draining;
      draining = true;
      try {
        if (preInit.ignored > 0) {
          instance._internals?.logger?.warn?.(`init, ${preInit.ignored} calls made before init were ignored, as ${PRE_INIT_CALL_LIMIT} were waiting already`);
        }
        preInit.kept = 0;
        preInit.ignored = 0;
        const replay = () => { for (const item of Countly.q.splice(0)) dispatchQueueItem(item); };
        if (!consentRequiredAtInit(init, client)) {
          replay();
        } else {
          // the calls made before init wait for the consent an app gives before init or right after it
          if (!instance.check_any_consent()) runQueuedConsentCalls();
          if (instance.check_any_consent()) replay();
          else if (client.ready && typeof client.ready.then === 'function') {
            client.ready.then(() => {
              if (instances.get(init.appKey) === instance && instance.check_any_consent()) Countly._internals.processAsyncQueue();
            }).catch(() => { /* ready failure already logged by core */ });
          }
        }
      } finally {
        replaying = false;
        draining = wasDraining;
      }
      Countly.i = instancesByAppKey(instances);
      if (Countly.noHeartBeat === true) stopShimHeartbeat();
      else startShimHeartbeat();
      return instance;
    },

    /** Stop the default instance. The instances of other app keys keep running and are stopped with their own halt. */
    halt(preventProcessing) {
      stopShimHeartbeat();
      openedAt = 0;
      if (preventProcessing) defaultInstance?.config?.storage?.destroy?.();
      try { defaultInstance?.halt?.(); } catch { /* teardown must never throw */ }
      Countly.q = [];
      Countly.noHeartBeat = false;
      Countly.i = undefined;
      for (const hook of Object.keys(replacedHooks)) {
        Countly[hook] = replacedHooks[hook];
        delete replacedHooks[hook];
      }
      preInit.kept = 0;
      preInit.ignored = 0;
      defaultInstance = null;
      if (instances.size) startShimHeartbeat();
    },

    giveConsent(f)          { onDefault('giveConsent', [f], (inst) => inst.giveConsent(f)); },
    removeConsent(f)        { onDefault('removeConsent', [f], (inst) => inst.removeConsent(f)); },
    check_consent(f)        { return defaultInstance?.check_consent?.(f) ?? false; },
    check_any_consent()     { return defaultInstance?.check_any_consent?.() ?? false; },
    cancel_event(key)       { return defaultInstance?.cancel_event?.(key) === true; },
    get_device_id_type()    { return defaultInstance ? defaultInstance.get_device_id_type() : VALUES_BEFORE_INIT.get_device_id_type; },
    get_remote_config(key)  { return defaultInstance ? defaultInstance.get_remote_config(key) : VALUES_BEFORE_INIT.get_remote_config; },
    recordMetrics()         { onDefault('recordMetrics', [], (inst) => inst.metrics?.record()); },
    content: {
      enterContentZone(f)  { onDefault('content.enterContentZone', [f], (inst) => inst.content?.enterContentZone?.(f)); },
      refreshContentZone() {
        Countly._internals.processAsyncQueue();
        onDefault('content.refreshContentZone', [], (inst) => inst.content?.refreshContentZone?.());
      },
      exitContentZone()    { onDefault('content.exitContentZone', [], (inst) => inst.content?.exitContentZone?.()); },
      previewContent(id)   { onDefault('content.previewContent', [id], (inst) => inst.content?.previewContent?.(id)); },
      setGlobalContentSegmentation(s) { onDefault('content.setGlobalContentSegmentation', [s], (inst) => inst.content?.setGlobalContentSegmentation?.(s)); },
      setTheme(t)          { onDefault('content.setTheme', [t], (inst) => inst.content?.setTheme?.(t)); },
    },
    feedback: {
      showNPS(n)    { onDefault('feedback.showNPS', [n], (inst) => inst.feedback?.showNPS?.(n)); },
      showSurvey(n) { onDefault('feedback.showSurvey', [n], (inst) => inst.feedback?.showSurvey?.(n)); },
      showRating(n) { onDefault('feedback.showRating', [n], (inst) => inst.feedback?.showRating?.(n)); },
    },
    remoteConfig: {
      exitABTestsForKeys(keys) { onDefault('remoteConfig.exitABTestsForKeys', [keys], (inst) => inst.remoteConfig?.exitABTestsForKeys?.(keys)); },
      registerDownloadCallback(cb) { onDefault('remoteConfig.registerDownloadCallback', [cb], (inst) => inst.remoteConfig?.registerDownloadCallback?.(cb)); },
      removeDownloadCallback(cb) { onDefault('remoteConfig.removeDownloadCallback', [cb], (inst) => inst.remoteConfig?.removeDownloadCallback?.(cb)); },
      clearAll() { onDefault('remoteConfig.clearAll', [], (inst) => inst.remoteConfig?.clearAll?.()); },
      testingDownloadVariantInformation(cb) {
        onDefault('remoteConfig.testingDownloadVariantInformation', [cb], (inst) => inst.remoteConfig?.testingDownloadVariantInformation?.(cb));
      },
      testingDownloadExperimentInformation(cb) {
        onDefault('remoteConfig.testingDownloadExperimentInformation', [cb], (inst) => inst.remoteConfig?.testingDownloadExperimentInformation?.(cb));
      },
      testingEnrollIntoVariant(key, variant, cb) {
        onDefault('remoteConfig.testingEnrollIntoVariant', [key, variant, cb], (inst) => inst.remoteConfig?.testingEnrollIntoVariant?.(key, variant, cb));
      },
      testingGetAllVariants() {
        return defaultInstance ? defaultInstance.remoteConfig.testingGetAllVariants() : VALUES_BEFORE_INIT['remoteConfig.testingGetAllVariants'];
      },
      testingGetVariantsForKey(key) {
        return defaultInstance ? defaultInstance.remoteConfig.testingGetVariantsForKey(key) : VALUES_BEFORE_INIT['remoteConfig.testingGetVariantsForKey'];
      },
      testingGetAllExperimentInfo() {
        return defaultInstance ? defaultInstance.remoteConfig.testingGetAllExperimentInfo() : VALUES_BEFORE_INIT['remoteConfig.testingGetAllExperimentInfo'];
      },
    },
  });

  // Every legacy instance method gets a global delegate to the default
  // instance, the way the legacy SDK copied instance members onto `Countly`.
  for (const name of LEGACY_INSTANCE_METHOD_NAMES) {
    if (name in Countly && !isPreInitStandIn(Countly[name])) continue;
    Countly[name] = (...args) => {
      if (defaultInstance) return defaultInstance[name]?.(...args);
      if (Object.prototype.hasOwnProperty.call(VALUES_BEFORE_INIT, name)) return VALUES_BEFORE_INIT[name];
      return keepCall(name, args);
    };
  }

  // a page the visitor has not opened yet can already ask for these
  for (const name of ['get_device_id', 'get_device_id_type', 'get_remote_config']) {
    const ask = Countly[name];
    Countly[name] = (...args) => (defaultInstance ? ask(...args) : VALUES_BEFORE_INIT[name]);
  }

  Countly._internals = {
    /** Synchronously replay Countly.q tuples through Countly methods. Re-entrancy-guarded. */
    processAsyncQueue() {
      if (draining) return;
      draining = true;
      try {
        const q = Countly.q.splice(0);
        for (const item of q) dispatchQueueItem(item);
      } finally {
        draining = false;
      }
    },

    /**
     * Drain Countly.q, then fold buffered events into rq SYNCHRONOUSLY via
     * events.flush() (client.flush() only awaits durability — its FLUSH emit is
     * deferred, so it does NOT perform the fold). Returns the flush promise.
     * @returns {Promise<void>|undefined}
     */
    sendEventsForced() {
      Countly._internals.processAsyncQueue();
      defaultInstance?.events?.flush();
      return defaultInstance?.flush?.();
    },

    /**
     * Legacy closeContent: remove the content iframe; falls back to
     * direct DOM removal when called after halt (no live instance owns the zone).
     */
    closeContent() {
      if (defaultInstance?.content?.closeContent) {
        defaultInstance.content.closeContent();
        return;
      }
      if (typeof document !== 'undefined') {
        document.getElementById('cly-content-iframe')?.remove();
      }
    },

    /**
     * Snapshot { eventQ, requestQ } from the LIVE queues (not the debounced
     * mirror); requestQ mapped to the flat wire shape.
     * @param {string} [appKey]
     */
    getLocalQueues(appKey) {
      const client = (appKey !== undefined && instances.has(appKey))
        ? instances.get(appKey)
        : defaultInstance;
      const snap = client?.snapshotQueues?.() ?? { eq: [], rq: [] };
      return {
        eventQ: snap.eq,
        requestQ: snap.rq.map((env) => toWireShape(env, client?.appKey)),
      };
    },

    /**
     * Legacy `_internals.getEventQueue()`: the events waiting to be sent.
     * @returns {Array<object>}
     */
    getEventQueue() { return Countly._internals.getLocalQueues().eventQ; },

    /**
     * Legacy `_internals.getRequestQueue()`: the waiting requests in the wire shape.
     * @returns {Array<object>}
     */
    getRequestQueue() { return Countly._internals.getLocalQueues().requestQ; },

    /** Legacy `_internals.clearQueue()`: drop every waiting request and event. */
    clearQueue() { defaultInstance?.flushQueues?.(); },

    /**
     * Legacy `_internals.log(level, message)`: write one SDK log line.
     * @param {string} level - for example "[INFO] "
     * @param {string} message
     */
    log(level, message) { logAtLevel(defaultInstance?._internals?.logger, level, message); },

    /**
     * Legacy log gathering hooks of the test harness.
     * @returns {object|null}
     */
    getLogGatheringState() { return defaultInstance?._internals?.logGathering?.state() ?? null; },
    /** @returns {Array<object>} */
    getLogBuffer() { return defaultInstance?._internals?.logGathering?.buffer() ?? []; },
    /** @returns {number} */
    getDroppedLogCount() { return defaultInstance?._internals?.logGathering?.dropped() ?? 0; },
    flushLogBuffer() { defaultInstance?._internals?.logGathering?.flush(); },

    /** Legacy id generators: 36-char UUID / 21-char secure id. */
    generateUUID() { return randomUUID(); },
    secureRandom() { return secureRandom21(); },

    /**
     * Legacy #isReferrerUsable; works pre-init (empty ignore list).
     * @param {string} [customReferrer] - falls back to document.referrer
     * @returns {boolean}
     */
    isReferrerUsable(customReferrer) {
      return isReferrerUsable(customReferrer, defaultInstance?.config?.ignoreReferrers);
    },

    /**
     * Legacy #prepareRequest: MUTATE `request`, stamping the common
     * wire params (app_key/device_id/sdk/t/av/metrics+_ua/time). Extra keys survive.
     * @param {Object} request
     */
    prepareRequest(request) {
      if (!request || typeof request !== 'object' || !defaultInstance) return;
      const cfg = defaultInstance.config ?? {};
      request.app_key = defaultInstance.appKey;
      request.device_id = defaultInstance.deviceId;
      request.sdk_name = cfg.sdkName;
      request.sdk_version = cfg.sdkVersion;
      request.t = DEVICE_ID_TYPE_TO_NUMERIC[defaultInstance.deviceIdType];
      request.av = cfg.appVersion;
      const ua = typeof cfg.ua === 'string' ? cfg.ua : '';
      if (!request.metrics) {
        request.metrics = JSON.stringify({ _ua: ua });
      } else {
        try {
          const m = JSON.parse(request.metrics);
          if (!m._ua) { m._ua = ua; request.metrics = JSON.stringify(m); }
        } catch { request.metrics = JSON.stringify({ _ua: ua }); }
      }
      request.timestamp = Date.now();
      const date = new Date();
      request.hour = date.getHours();
      request.dow = date.getDay();
      request.tz = -date.getTimezoneOffset();
    },

    /**
     * Captured transport sends in fire order (legacy #getGeneratedRequests);
     * [] for builds whose transport doesn't capture (edge).
     * @param {string} [appKey] - selects a non-default instance
     * @returns {Array<{functionName: string, url: string, params: Object}>}
     */
    testingGetRequests(appKey) {
      const client = (appKey !== undefined && instances.has(appKey))
        ? instances.get(appKey)
        : defaultInstance;
      return client?.config?.transport?.sentRequests?.() ?? [];
    },

    /**
     * Legacy `_internals.isUUID` — provided by the testUtils plugin.
     * @param {string} value
     * @returns {boolean}
     */
    isUUID(value) { return defaultInstance?.testUtils?.isUUID?.(value) ?? false; },

    /** Legacy `_internals.setFakeRequestHandler`. */
    setFakeRequestHandler(handler) { defaultInstance?.testUtils?.setFakeRequestHandler?.(handler); },
    /** Legacy `_internals.getFakeRequestHandler`. */
    getFakeRequestHandler() { return defaultInstance?.testUtils?.getFakeRequestHandler?.() ?? null; },

    /** Internal numeric enum incl. URL_PROVIDED=3 (no public collapse). */
    getInternalDeviceIdType() {
      const t = defaultInstance?.deviceIdType;
      return DEVICE_ID_TYPE_TO_NUMERIC[t] ?? -1;
    },

    isResponseValid: isResponseValidStrict,
    isResponseValidBroad,

    store(...args) { return defaultStorage.setValueInStorage(...args); },
    getValueFromStorage(...args) { return defaultStorage.getValueFromStorage(...args); },
    setValueInStorage(...args) { return defaultStorage.setValueInStorage(...args); },
    removeValueFromStorage(...args) { return defaultStorage.removeValueFromStorage(...args); },

    setToken(token) { defaultStorage.setValueInStorage('cly_token', token); },
    getToken() {
      const t = defaultStorage.getValueFromStorage('cly_token');
      defaultStorage.removeValueFromStorage('cly_token');
      return t;
    },
    loadJS(js, callback) {
      if (typeof document === 'undefined') return;
      const s = document.createElement('script');
      s.type = 'text/javascript';
      s.src = js;
      if (typeof callback === 'function') { s.onload = callback; s.onerror = callback; }
      (document.head || document.body || document.documentElement).appendChild(s);
    },
  };

  if (userAgent) {
    Countly._internals.currentUserAgentString = userAgent.currentUserAgentString;
    Countly._internals.userAgentDeviceDetection = userAgent.userAgentDeviceDetection;
    Countly._internals.userAgentSearchBotDetection = userAgent.userAgentSearchBotDetection;
  }

  // Global userData: the default instance's accumulator once it exists;
  // before that the calls wait in Countly.q, in order with the other calls.
  const globalUserData = {};
  for (const op of [...USER_DATA_OPERATIONS, 'save']) {
    globalUserData[op] = (...args) => {
      if (defaultInstance) return defaultInstance.userData[op](...args);
      keepCall(`userData.${op}`, args);
      return undefined;
    };
  }
  Countly.userData = globalUserData;

  const dispatchDotted = (owner, dottedName, args) => {
    const dot = dottedName.indexOf('.');
    const prefix = dottedName.slice(0, dot);
    const method = dottedName.slice(dot + 1);
    if (prefix !== 'userData' && prefix !== 'content' && prefix !== 'feedback' && prefix !== 'remoteConfig') return;
    const namespace = owner?.[prefix];
    if (namespace && typeof namespace[method] === 'function') namespace[method](...args);
  };

  // Legacy #processAsyncQueue item forms: a bare function; or
  // [appKey?, method, ...args] where appKey routes to a named instance when it
  // exists, `method` is an instance method, a `userData.` / `content.` /
  // `feedback.` / `remoteConfig.` namespaced method, or finally a global
  // `Countly.*` function.
  /**
   * A queued call threw: it is skipped, logged as an error and counted as
   * e901, so that the calls queued after it still run.
   * @param {string} what - the queued function or call
   * @param {any} error
   */
  const queuedCallFailed = (what, error) => {
    const logger = defaultInstance?._internals?.logger;
    logger?.error?.(`processAsyncQueue, a queued ${what} threw and was skipped:[${error}]`);
    logger?.code?.('e901');
  };

  /**
   * Run a queued call with the time it was made, when it has one.
   * @param {any} item - the queued call
   * @param {any} inst - the instance it runs on
   * @param {Function} run
   */
  const atCallTime = (item, inst, run) => {
    const at = item && typeof item.clyCalledAt === 'number' ? Math.max(item.clyCalledAt, openedAt) : undefined;
    if (typeof at === 'number' && inst && typeof inst._withCallTime === 'function') inst._withCallTime(at, run);
    else run();
  };

  const dispatchQueueItem = (item) => {
    if (typeof item === 'function') {
      try { atCallTime(item, defaultInstance, () => item()); } catch (e) { queuedCallFailed('function', e); }
      return;
    }
    if (!Array.isArray(item) || item.length === 0) return;
    if (typeof item[0] === 'string' && waiting.has(item[0])) {
      Countly.q.push(item);
      return;
    }
    let inst = defaultInstance;
    let arg = 0;
    if (typeof item[0] === 'string' && instances.has(item[0])) {
      inst = instances.get(item[0]);
      arg = 1;
    }
    const name = item[arg];
    if (typeof name !== 'string') return;
    const args = item.slice(arg + 1);
    let value;
    try {
      atCallTime(item, inst, () => {
        if (inst && typeof inst[name] === 'function') { value = inst[name](...args); return; }
        if (name.indexOf('.') !== -1) { dispatchDotted(inst ?? Countly, name, args); return; }
        if (typeof Countly[name] === 'function') value = Countly[name](...args);
      });
    } catch (e) { queuedCallFailed(`call:[${name}]`, e); }
    if (typeof item.clySettle === 'function') item.clySettle(value);
  };

  Object.defineProperty(Countly, 'ignore_visitor', {
    configurable: true,
    enumerable: true,
    get: () => (defaultInstance ? (defaultInstance.ignore_visitor ?? false) : snippetIgnoreVisitor),
    set: (value) => {
      snippetIgnoreVisitor = value === true;
      if (!defaultInstance) return;
      if (value === true) defaultInstance.client.optOut();
      else defaultInstance.client.optIn();
    },
  });

  return Countly;
}
