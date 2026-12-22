import { createBus }            from './bus.js';
import { createLogger } from './logger.js';
import { createDeviceIdManager, isUsableDeviceId } from './device-id.js';
import { createConsentManager } from './consent.js';
import { withTempConsent } from './temp-consent.js';
import { createBackoff }        from './backoff.js';
import { createRequestQueue }   from './request-queue.js';
import { createEventQueue }     from './event-queue.js';
import { createRequestBuilder, isResponseValidStrict, isResponseValidBroad, WIRE_KEY } from './request-builder.js';
import { createBehaviorSettings, filterSegmentationBySBS } from './behavior-settings.js';
import { createEventMetadataTracker } from './event-metadata.js';
import { createHealthCheck }      from './health-check.js';
import { isHttpUrl }              from './sanitize.js';
import { createTrackingGate }     from './tracking-gate.js';
import { createDirectSender }     from './direct-send.js';
import { createLogGathering }    from './log-gathering.js';
import { DEFAULT_CONFIG, SERVER_LIMITS_DEFAULT, BusEvent, ClientEvent, TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC, isInternalEventKey } from './constants.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from './zone-free.js';

// plugin.name → console module tag (cross-SDK parity with the mobile SDKs).
// Plugins not listed (e.g. test-utils) use the base logger (bare [Countly]).
const MODULE_TAG = {
  events: 'ModuleEvents', sessions: 'ModuleSessions', views: 'ModuleViews',
  'spa-views': 'ModuleViews', clicks: 'ModuleViews', scrolls: 'ModuleViews',
  links: 'ModuleViews', heatmap: 'ModuleViews', forms: 'ModuleViews',
  crashes: 'ModuleCrash', 'remote-config': 'ModuleRemoteConfig', 'ab-testing': 'ModuleRemoteConfig',
  users: 'ModuleUserProfile', metrics: 'ModuleConfiguration', feedback: 'ModuleFeedback',
  'star-rating': 'ModuleRatings', content: 'ModuleContent', location: 'ModuleLocation',
  attribution: 'ModuleAttribution', utm: 'ModuleAttribution', apm: 'ModuleAPM',
  bulk: 'ModuleBulk', orientation: 'ModuleViews',
};

/**
 * The developer's config values that SDK Behavior Settings can override, by
 * setting key. Undefined values are left to the defaults.
 * @param {Record<string, any>} cfg
 * @returns {Record<string, any>}
 */
const DIRECT_REQUEST_RESERVED_KEYS = new Set([
  'app_key', 'device_id', 't', 'timestamp', 'hour', 'dow', 'tz', 'sdk_name', 'sdk_version',
  'av', 'old_device_id', 'rr', 'dr', 'checksum', 'checksum256',
]);

/**
 * Why the SDK cannot start with this config (guide § Initialization), or null.
 * @param {Record<string, any>} cfg
 * @returns {string|null}
 */
const initProblem = (cfg) => {
  if (!isHttpUrl(cfg.url)) return 'the server url must be an absolute http or https url';
  if (typeof cfg.appKey !== 'string' || !cfg.appKey.length) return 'the app key is missing';
  if (cfg.appKey === 'YOUR_APP_KEY') return 'the app key is the placeholder YOUR_APP_KEY';
  return null;
};

const developerSettings = (cfg) => ({
  rqs: cfg.maxQueueSize,
  eqs: cfg.maxEventBatchSize,
  sui: cfg.sessionUpdateSeconds,
  lkl: cfg.maxKeyLength,
  lvs: cfg.maxValueSize,
  lsv: cfg.maxSegmentationValues,
  lbc: cfg.maxBreadcrumbCount,
  ltlpt: cfg.maxStackTraceLinesPerThread,
  ltl: cfg.maxStackTraceLineLength,
  dort: cfg.maxRequestAgeHours,
  czi: cfg.contentZoneTimerInterval,
  ast: cfg.manualSessionControl === false,
  ...(cfg.disableBackoff === true ? { bom: false } : {}),
  ...(cfg.requireConsent === true ? { cr: true } : {}),
});

export function createClient(userConfig) {
  const cfg = { ...DEFAULT_CONFIG, ...userConfig };
  if (!cfg.transport || !cfg.storage) {
    throw new Error('createClient requires transport + storage adapters (pass them or use a platform entry)');
  }

  const constructedAt = Date.now();
  // everything this instance stores stays under the app key of its config, also after changeAppKey
  const storageAppKey = cfg.appKey;
  const healthCheck = createHealthCheck({
    storage: cfg.storage,
    key: `countly:${cfg.appKey}:healthCheck`,
    debug: (msg) => logger.debug(msg),
  });
  let logGathering = null;
  const logger = createLogger({
    ...cfg,
    healthCheck,
    gather: (level, message, moduleTag, line) => { if (logGathering) logGathering.record(level, message, moduleTag, line); },
    gatherWants: (level) => !!logGathering && logGathering.wants(level),
  });
  const cfgLog = logger.child('ModuleConfiguration');
  // A same-origin path, as used behind a first-party proxy, is resolved against the page address.
  if (typeof cfg.url === 'string' && /^\/(?!\/)/.test(cfg.url)
      && typeof location !== 'undefined' && location && /^https?:$/.test(location.protocol)) {
    cfg.url = `${location.protocol}//${location.host}${cfg.url}`;
  }
  if (typeof cfg.url === 'string' && /\/+$/.test(cfg.url)) {
    cfg.url = cfg.url.replace(/\/+$/, '');
    cfgLog.warn('initialize, trailing slashes were removed from the server url');
  }
  if (cfg.metricOverride && typeof cfg.metricOverride === 'object' && typeof cfg.metricOverride._app_version === 'string' && cfg.metricOverride._app_version) {
    cfg.appVersion = cfg.metricOverride._app_version;
  }
  if (Array.isArray(cfg.startupWarnings)) {
    for (const warning of cfg.startupWarnings) {
      if (warning && typeof warning === 'object') {
        cfgLog.warn(warning.message);
        if (warning.code) cfgLog.code(warning.code);
      } else {
        cfgLog.warn(warning);
      }
    }
  }
  for (const key of ['failTimeoutMs', 'requestTimeoutMs']) {
    const value = cfg[key];
    if (!(typeof value === 'number' && Number.isFinite(value) && value >= 1000)) {
      cfgLog.warn(`initialize, ${key} must be a number of at least 1000 milliseconds; the default [${DEFAULT_CONFIG[key]}] is used instead of:[${String(value)}]`);
      cfgLog.code('w121');
      cfg[key] = DEFAULT_CONFIG[key];
    }
  }
  if (typeof cfg.deviceId === 'number' && Number.isFinite(cfg.deviceId)) cfg.deviceId = String(cfg.deviceId);
  if (cfg.deviceId !== undefined && cfg.deviceId !== null && !isUsableDeviceId(cfg.deviceId)) {
    cfgLog.warn(`initialize, deviceId must be a non-empty string; it is ignored:[${String(cfg.deviceId)}]`);
    cfgLog.code('w121');
  }
  if (!isUsableDeviceId(cfg.deviceId)) delete cfg.deviceId;
  const startProblem = initProblem(cfg);
  if (startProblem) cfgLog.error(`initialize, ${startProblem}; the SDK does not start`);
  const notStarted = startProblem !== null;
  const blockedCall = () => {
    if (halted) {
      logger.warn('the SDK was halted; the call is ignored until resume()');
      return true;
    }
    const blocked = tracking.blocked();
    if (blocked && notStarted) logger.warn('the SDK did not start because of an invalid configuration; the call is ignored');
    return blocked;
  };
  const bus    = createBus({ onError: (e, ev) => logger.error(`bus handler error on ${ev}`, e) });
  {
    let sf = cfg.saltFormat ?? 'web';
    if (sf !== 'web' && sf !== 'json') {
      logger.warn(`invalid saltFormat:[${sf}]; falling back to 'web'`);
      logger.code('w121');
      sf = 'web';
    }
    cfg.saltFormat = sf;
  }

  let eventQueue;

  const deviceIdMgr = createDeviceIdManager({
    appKey: cfg.appKey, storage: cfg.storage, bus, logger: logger.child('ModuleDeviceId'),
    deviceId: cfg.deviceId, offlineMode: cfg.offlineMode, clearStoredID: cfg.clearStoredID,

    initialDeviceState: cfg.initialDeviceState,
    freshDeviceState: cfg.freshDeviceState,
    onBeforeNonMergeChange: (newId) => {
      try {
        if (typeof newId === 'string') requestQueue.announceChange(newId, DEVICE_ID_TYPE_TO_NUMERIC['developer-supplied']);
        flushConsentState();
        bus.emit(BusEvent.DEVICE_ID_WILL_CHANGE);
        eventQueue?.flush();
        flushPendingUserData();
        bus.emit(BusEvent.END_SESSION_FOR_ID_CHANGE);
      }
      catch (e) { logger.error('non-merge change-id event-fold error', e); }
    },
    onBeforeMergeChange: (newId) => {
      try {
        if (typeof newId === 'string') requestQueue.announceChange(newId, DEVICE_ID_TYPE_TO_NUMERIC['developer-supplied']);
        eventQueue?.flush();
        flushPendingUserData();
      }
      catch (e) { logger.error('merge change-id event-fold error', e); }
    },
  });
  cfg.offlineMode = deviceIdMgr.isTemporary();

  const behaviorSettings = createBehaviorSettings({
    appKey: () => cfg.appKey, url: () => cfg.url, sdkName: cfg.sdkName, sdkVersion: cfg.sdkVersion,
    deviceId: () => deviceIdMgr.current().id,
    deviceIdTypeNumeric: () => DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type],
    storage: cfg.storage,
    // the settings for a device ID wait, like the other requests outside the queue, for a merge into it
    transport: {
      send: (req) => {
        const wait = requestQueue.whenMayProceed(req && req.payload ? req.payload.device_id : undefined);
        return wait ? wait.then(() => cfg.transport.send(req)) : cfg.transport.send(req);
      },
    },
    bus, logger: logger.child('ModuleServerConfig'),
    bootstrap: cfg.behaviorSettings, disabled: cfg.disableSBSUpdates,
    developer: developerSettings(cfg),
    requestTimeoutMs: cfg.requestTimeoutMs,
    ua: cfg.ua,
    salt: cfg.salt, saltFormat: cfg.saltFormat,
    appVersion: () => cfg.appVersion,
    requestCompression: cfg.enableRequestCompression === true,
    disableContentTriggers: cfg.disableAutoContentTriggers === true,
    offlineMode: () => cfg.offlineMode,
    blocked: () => tracking.blocked() || undecided(),
    queueLength: () => requestQueue.length(),
  });

  const givenConsent = createConsentManager({
    appKey: cfg.appKey, storage: cfg.storage, bus, logger: logger.child('ModuleConsent'),
    requireConsent: behaviorSettings.get('cr'),
  });
  /** The consent for the features: the given one, or before a decision of the visitor what the temporary mode allows. */
  const consentMgr = cfg.enableTempConsentMode === true
    ? withTempConsent({
      consent: givenConsent, bus, logger: logger.child('ModuleConsent'), decided: cfg.giveAllConsents === true, remembers: cfg.webSdkRules === true,
      onUndecided: () => keepInMemory(), onAccepted: () => storeAndSend(), onRefused: (...args) => forget(...args),
    })
    : givenConsent;
  const undecided = () => cfg.enableTempConsentMode === true && consentMgr.isUndecided();
  healthCheck.setAreaAllowed((area) => !consentMgr.isRequired() || consentMgr.has(area));

  let bootstrapDeferred = false;
  const tracking = createTrackingGate({
    appKey: cfg.appKey, storage: cfg.storage,
    ignoreVisitor: cfg.ignoreVisitor === true || notStarted,
    initialOptOut: cfg.initialOptOut === true,
    logger: logger.child('ModuleConsent'),
    onChange: (optedOut) => {
      if (optedOut || tracking.blocked() || undecided() || !bootstrapDeferred) return;
      bootstrapDeferred = false;
      runBootstrapSends();
    },
  });
  if (tracking.isIgnoredVisitor()) {
    logger.info('ignoreVisitor=true (e.g. botDetection match) — tracking disabled for this visitor');
  }

  const builder = createRequestBuilder(cfg, logger.child('ModuleRequestQueue'));
  const eventMetadata = createEventMetadataTracker();
  const sharedParts = new Map();
  /**
   * The client's one instance of a part that several plugins use, made by the first plugin that asks for it, so
   * that a page without those plugins does not carry the part's code.
   * @param {string} key - the name of the part
   * @param {(inputs: { logger: any, behaviorSettings: any, config: Record<string, any> }) => any} make - makes the part
   * @returns {any} the part
   */
  const sharedPart = (key, make) => {
    if (!sharedParts.has(key)) sharedParts.set(key, make({ logger, behaviorSettings, config: cfg }));
    return sharedParts.get(key);
  };

  const queueCap = () => behaviorSettings.get('rqs');

  const backoff = createBackoff(() => ({
    enabled:            behaviorSettings.get('bom'),
    acceptedTimeoutMs:  behaviorSettings.get('bom_at') * 1000,
    queueFullnessRatio: behaviorSettings.get('bom_rqp'),
    requestAgeHours:    behaviorSettings.get('bom_ra'),
    pauseMs:            behaviorSettings.get('bom_d') * 1000,
  }), queueCap, logger.child('ModuleRequestQueue'), healthCheck);

  const limits = () => ({
    ...SERVER_LIMITS_DEFAULT,
    maxKeyLength:            behaviorSettings.get('lkl'),
    maxValueSize:            behaviorSettings.get('lvs'),
    maxSegmentationValues:   behaviorSettings.get('lsv'),
    maxBreadcrumbCount:      behaviorSettings.get('lbc'),
    maxStackTraceLines:      behaviorSettings.get('ltlpt'),
    maxStackTraceLineLength: behaviorSettings.get('ltl'),
  });

  // Request compression (guide § Request Compression): the server URL whose
  // last behavior settings answer said that it reads gzip bodies, kept in
  // memory only, and the stop after a compressed request was not accepted.
  const compressionOn = cfg.enableRequestCompression === true;
  let gzipAcceptingUrl = null;
  let compressionStopped = false;
  if (compressionOn) {
    bus.on(BusEvent.SBS_ANSWER, ({ answer, url } = {}) => {
      const accepted = !!answer && answer.gzip === true;
      gzipAcceptingUrl = accepted ? url : null;
      if (accepted && compressionStopped) {
        compressionStopped = false;
        logger.info('a behavior settings answer says that the server reads compressed bodies; requests are compressed again');
      }
      logger.debug(`the server ${accepted ? 'reads' : 'does not say it reads'} compressed request bodies`);
    });
  }
  /**
   * Whether the transport is asked to compress the body of a request: only
   * a POST that is not a multipart upload, to the server that said it reads
   * compressed bodies, while compression is not stopped.
   * @param {object} req - the transport request
   * @returns {boolean}
   */
  const mayCompress = (req) => compressionOn && !compressionStopped && gzipAcceptingUrl !== null && gzipAcceptingUrl === cfg.url
    && !!req && req.method !== 'GET' && req.upload === undefined && req.compress !== false;

  {
    const rawTransport = cfg.transport;
    /**
     * Send a request with its body compressed, and stop compression when the
     * server, or something in front of it, answers without accepting it.
     * @param {object} req - the transport request
     * @returns {Promise<import('./types.js').TransportResult>}
     */
    const sendCompressed = (req) => Promise.resolve(rawTransport.send({ ...req, compress: true })).then((result) => {
      if (!result || !result.compressed) return result;
      logger.debug(`the request body was sent gzip-compressed, [${result.compressed.from}] -> [${result.compressed.to}] bytes`);
      const accepted = req.queued === true ? isResponseValidStrict(result.status, result.body) : isResponseValidBroad(result.status, result.body);
      if (result.status && !accepted && !compressionStopped) {
        compressionStopped = true;
        logger.info('a compressed request was refused; requests are sent uncompressed until a behavior settings answer says that the server reads compressed bodies, or the SDK starts again');
      }
      return result;
    });
    cfg.transport = {
      ...rawTransport,
      send: (req) => {
        if (tracking.blocked()) {
          logger.debug?.('transport send suppressed: tracking blocked for this visitor', { functionName: req?.functionName });
          return Promise.resolve({ ok: false, status: 0, body: '', durationMs: 0, blockedByTrackingGate: true });
        }
        if (undecided() && req?.queued !== true) {
          logger.debug?.('transport send suppressed: the visitor has not decided about the consent yet', { functionName: req?.functionName });
          return Promise.resolve({ ok: false, status: 0, body: '', durationMs: 0 });
        }
        if (behaviorSettings.get('networking') === false && req?.functionName !== 'server_config') {
          logger.debug?.('transport send suppressed by SBS networking=false', { functionName: req?.functionName });
          return Promise.resolve({ ok: false, status: 0, body: '', durationMs: 0, blockedByNetworkingGate: true });
        }
        if (mayCompress(req)) return sendCompressed(req);
        return rawTransport.send(req);
      },
    };
  }

  const direct = createDirectSender({
    cfg,
    transport: () => cfg.transport,
    tracking,
    consent: consentMgr,
    behaviorSettings,
    deviceId: () => deviceIdMgr.current().id,
    deviceIdTypeNumeric: () => DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type],
    queueLength: () => requestQueue.length(),
    isHalted: () => halted,
    logger: logger.child('ModuleRequestQueue'),
    whenMayProceed: (id) => requestQueue.whenMayProceed(id),
  });

  const stamper = async (envelope, queueLength) => builder.stamp(envelope, {
    appKey:       cfg.appKey,
    queueSize:    () => queueLength,
    deviceIdType: deviceIdMgr.current().type,
  });

  const validator = (status, body) => isResponseValidStrict(status, body);

  const pendingUserDataFlushers = [];
  let flushingUserData = false;
  const flushPendingUserData = () => {
    if (flushingUserData) return;
    flushingUserData = true;
    try {
      for (const cb of pendingUserDataFlushers) {
        try { cb(); } catch (e) { logger.error('pending user-data flush error', e); }
      }
    } finally { flushingUserData = false; }
  };
  const registerPendingUserDataFlusher = (cb) => { if (typeof cb === 'function') pendingUserDataFlushers.push(cb); };

  const requestQueue = createRequestQueue({
    cfg, storage: cfg.storage, transport: cfg.transport, bus, logger: logger.child('ModuleRequestQueue'), backoff,
    stamp: stamper, validator,
    isDeviceTemporary: () => deviceIdMgr.isTemporary(),
    deviceIdTypeNumeric: () => DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type],
    queueCap,
    dropAgeHours: () => behaviorSettings.get('dort'),
    trackingOff: () => behaviorSettings.get('tracking') === false,
    networkingOff: () => behaviorSettings.get('networking') === false,
    tabStorage: cfg.tabStorage,
    isHidden: () => typeof document !== 'undefined' && !!document && document.hidden === true,
    flushEvents: () => { eventQueue?.flush(); },
    currentDeviceId: () => deviceIdMgr.current().id,
    isBlocked: blockedCall,
    beforePush: (env) => {
      const p = env && env.payload;
      if (p && p.user_details === undefined && p.events === undefined) flushPendingUserData();
    },
  });

  logGathering = createLogGathering({
    bus,
    logger: logger.child('ModuleLogGathering'),
    hasConsent: (feature) => consentMgr.has(feature),
    queueUpload: (fields, forDeviceId) => requestQueue.push(builder.build(fields, { deviceId: () => forDeviceId, serverLimits: limits })),
    deviceId: () => deviceIdMgr.current().id,
    uploadInFlight: () => {
      const payload = requestQueue.inFlightPayload();
      return !!(payload && payload.sdk_logs !== undefined);
    },
    decided: cfg.disableSBSUpdates === true || cfg.offlineMode === true || notStarted,
  });

  eventQueue = createEventQueue({
    isBlocked: blockedCall,
    maxEventBatchSize: () => behaviorSettings.get('eqs'), bus,
    storage: cfg.storage, appKey: cfg.appKey, logger: logger.child('ModuleEvents'),
    persistDebounceMs: cfg.persistDebounceMs,
    filterEvent: (event) => {
      if (event && isInternalEventKey(event.key)) return event;
      const eb = behaviorSettings.get('eb');
      const ew = behaviorSettings.get('ew');
      const allowKey =
        behaviorSettings.has('eb') ? !eb.includes(event.key)
        : behaviorSettings.has('ew') && ew.length ? ew.includes(event.key)
        : true;
      if (!allowKey) return null;
      if (event && event.segmentation && typeof event.segmentation === 'object') {
        event.segmentation = filterSegmentationBySBS(behaviorSettings, event.key, event.segmentation);
      }
      return event;
    },
    initialBuffer: cfg.initialEventBuffer,
    clearStoredID: cfg.clearStoredID,
    pushRequest: (req) => requestQueue.push(req),
    onBeforeEvent: () => flushPendingUserData(),
    onEventDropped: (ev) => eventMetadata.noteEvent(ev && ev.peid),
    buildRequest: (events) => builder.build({ events }, {
      deviceId: () => deviceIdMgr.current().id,
      serverLimits: limits,
      eventMetadata,
    }),
    buildClearRequest: (events, oldState) => {
      const req = builder.build({ events }, {
        deviceId: () => oldState.id,
        serverLimits: limits,
        eventMetadata,
      });
      const tNum = DEVICE_ID_TYPE_TO_NUMERIC[oldState.type];
      if (tNum !== undefined && req && req.payload) req.payload.t = tNum;
      return req;
    },
  });

  bus.on(BusEvent.REQUEST_FAILED, ({ error, result }) => {
    const answer = (result && typeof result === 'object') ? result : error;
    if (!answer || typeof answer !== 'object') return;
    healthCheck.recordFailedRequest(answer.status, answer.body);
  });
  bus.on(BusEvent.SESSION_ENDED, () => { healthCheck.save(); });

  let hcDeferred = false;
  let hcSent = false;
  let hcBootstrapped = false;
  let visitSession = null;

  bus.on(BusEvent.SESSION_BEGAN, (info) => {
    if (cfg.healthCheckPerVisit !== true) return;
    if (info && info.resumed === true) {
      if (visitSession === null) visitSession = 'resumed';
      return;
    }
    visitSession = 'new';
    if (hcBootstrapped) client.sendHealthCheck();
  });

  let mergesBeforeSbs = 0;
  bus.on(BusEvent.REQUEST_SENT, ({ envelope } = {}) => {
    if (mergesBeforeSbs === 0 || !envelope || !envelope.payload || envelope.payload.old_device_id === undefined) return;
    mergesBeforeSbs--;
    if (mergesBeforeSbs === 0) Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
  });

  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ before, after, merge }) => {
    if (before === TEMPORARY_ID_VALUE && typeof after === 'string' && after) {
      requestQueue.announceChange(after, DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type]);
      requestQueue.rewriteDeviceId(after, DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type]);
      cfg.offlineMode = false;
      if (hcDeferred) {
        hcDeferred = false;
        client.sendHealthCheck();
      }
      if (!cfg.disableSBSUpdates) {
        Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
      }
    } else if (after === TEMPORARY_ID_VALUE) {
      cfg.offlineMode = true;
    } else if (merge === false && !cfg.disableSBSUpdates) {
      Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
    } else if (merge === true && !cfg.disableSBSUpdates) {
      mergesBeforeSbs++;
    }
  });

  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ merge }) => {
    if (merge === false) {
      if (consentMgr.isRequired()) {
        const granted = consentMgr.getConsent();
        if (granted.length > 0) consentMgr.clearAllSilently('deviceIdChangedNotMerged');
      }
    }
  });

  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ before, merge }) => {
    if (merge === true && before !== TEMPORARY_ID_VALUE) {
      requestQueue.push(builder.build({ old_device_id: before }, {
        deviceId: () => deviceIdMgr.current().id,
        serverLimits: limits,
      }));
    }
  });

  let consentSendTimer = null;
  /**
   * Queue the full consent state right away, while consent is required.
   */
  const sendConsentState = () => {
    if (consentSendTimer) { sdkClearTimeout(consentSendTimer); consentSendTimer = null; }
    if (destroyed || halted || !consentMgr.isRequired() || undecided()) return;
    const afterSet = new Set(consentMgr.getConsent());
    const consentRecord = {};
    for (const f of consentMgr.getRegistered()) consentRecord[f] = afterSet.has(f);
    requestQueue.push(builder.build({ consent: JSON.stringify(consentRecord) }, {
      deviceId: () => deviceIdMgr.current().id,
      serverLimits: limits,
    }));
  };

  /**
   * Queue the consent state after about a second, so changes made together
   * go out as one request with the final state.
   */
  const scheduleConsentState = () => {
    if (consentSendTimer) sdkClearTimeout(consentSendTimer);
    consentSendTimer = sdkSetTimeout(sendConsentState, 1000);
  };

  /**
   * Queue a consent state that is still waiting for its timer, so that it is
   * sent under the device ID it belongs to.
   */
  const flushConsentState = () => {
    if (consentSendTimer) sendConsentState();
  };

  bus.on(BusEvent.CONSENT_CHANGED, (change) => {
    if (change && change.silent) return;
    if (!consentMgr.isRequired()) return;
    scheduleConsentState();
  });
  bus.on(BusEvent.DESTROY, () => { if (consentSendTimer) { sdkClearTimeout(consentSendTimer); consentSendTimer = null; } });

  let initialConsentGiven = false;
  /**
   * Give the consent of the init config (consent, giveAllConsents) once
   * consent is required: at init, or when the server's behavior settings
   * start requiring it later. While consent is not required it has no effect.
   * @param {boolean} [atInit] - true for the call at the end of init
   */
  const giveInitialConsent = (atInit) => {
    const features = cfg.giveAllConsents === true ? 'all' : cfg.consent;
    if (initialConsentGiven || !features || (Array.isArray(features) && !features.length)) return;
    if (!consentMgr.isRequired()) {
      if (atInit) logger.child('ModuleConsent').info('initialize, consent is not required, so the consent of the init config has no effect for now');
      return;
    }
    initialConsentGiven = true;
    consentMgr.giveConsent(features);
  };

  bus.on(BusEvent.SBS_CHANGED, (payload) => {
    const changed = payload?.changed ?? payload;
    if (changed && 'cr' in changed) {
      consentMgr.setRequired(changed.cr === true);
      if (isReady) giveInitialConsent();
    }
  });

  const pluginRegistry = [];
  const pluginApi = {};
  let destroyed = false;
  let halted = false;
  let isReady = false;

  let settingsRefreshing = false;
  bus.on(BusEvent.SBS_CHANGED, (payload) => {
    const changed = payload?.changed ?? payload;
    if (changed && 'scui' in changed && settingsRefreshing && !destroyed && !halted) behaviorSettings.startAutoRefresh();
  });

  /**
   * Fetch the behavior settings when the page becomes visible again and scui
   * hours have passed since the last fetch.
   */
  const onVisibilityChange = () => {
    if (!settingsRefreshing || destroyed || halted) return;
    if (document.visibilityState !== 'visible' || !behaviorSettings.isStale()) return;
    Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
  };
  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    sdkAddListener(document, 'visibilitychange', onVisibilityChange);
    bus.on(BusEvent.DESTROY, () => sdkRemoveListener(document, 'visibilitychange', onVisibilityChange));
  }

  const runBootstrapSends = () => {
    if (destroyed || halted) return;
    if (!cfg.disableSBSUpdates) {
      behaviorSettings.fetchNow();
      if (!destroyed) {
        behaviorSettings.startAutoRefresh();
        settingsRefreshing = true;
      }
    } else {
      behaviorSettings.settle(false);
    }
    if (behaviorSettings.get('ecz')) client.content?._enterBySdk?.();
    hcBootstrapped = true;
    const continuedVisit = cfg.healthCheckPerVisit === true && visitSession === 'resumed';
    if (!destroyed && !continuedVisit) client.sendHealthCheck();
  };

  const ready = (async () => {
    await Promise.all([
      requestQueue.rehydrate(),
      eventQueue.rehydrate(),
      consentMgr.rehydrate(),
      behaviorSettings.rehydrate(),
      tracking.rehydrate(),
      healthCheck.rehydrate(),
    ]);
    await deviceIdMgr.rehydrate(cfg.clearStoredID
      ? (oldState) => { eventQueue.flushClearPending(oldState); }
      : undefined);
  })().then(() => {
    if (destroyed || halted) return;
    giveInitialConsent();
    if (consentMgr.isRequired()) scheduleConsentState();
    if (!deviceIdMgr.isTemporary()) {
      requestQueue.rewriteDeviceId(deviceIdMgr.current().id, DEVICE_ID_TYPE_TO_NUMERIC[deviceIdMgr.current().type]);
    }
    isReady = true;
    bus.emit(BusEvent.READY);
    if (tracking.blocked() || undecided()) bootstrapDeferred = true;
    else runBootstrapSends();
    requestQueue.start();
    if (!destroyed && cfg.disableHeartbeat !== true) {
      startHeartbeat();
      startUpdateTimer();
    }
  }).catch((e) => {
    logger.error('client ready failed', e);
  });

  /** Keep what is recorded from now on in memory, until the visitor decides about the consent. */
  const keepInMemory = () => {
    eventQueue.keepInMemory(true);
    requestQueue.holdNew();
    cfg.storageHold?.hold();
    logger.info('the visitor has not decided about the consent yet; what is recorded stays in memory and is not sent');
  };
  /** Ask the server for what the features waited for. */
  const catchUp = () => {
    if (!isReady || tracking.blocked()) return;
    if (bootstrapDeferred) {
      bootstrapDeferred = false;
      runBootstrapSends();
    } else if (!cfg.disableSBSUpdates) Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
  };
  /** The visitor accepted: store what was recorded and send it. */
  const storeAndSend = () => {
    logger.info('the visitor gave the consent; what was recorded before is stored and sent');
    cfg.storageHold?.release();
    requestQueue.releaseNew();
    eventQueue.keepInMemory(false);
    catchUp();
  };
  /**
   * The visitor refused, or another one came: delete what was recorded.
   * @param {() => void} resetFeatures
   * @param {boolean} nextVisitor - true when the consent of the next visitor is not known either
   */
  const forget = (resetFeatures, nextVisitor) => {
    logger.info('the visitor did not give the consent; what was recorded is deleted');
    cfg.storageHold?.drop();
    resetFeatures();
    eventQueue.clear();
    requestQueue.dropNew();
    healthCheck.reset();
    if (nextVisitor) return;
    eventQueue.keepInMemory(false);
    bus.emit(BusEvent.CONSENT_REFUSED);
    scheduleConsentState();
    catchUp();
  };
  if (undecided()) keepInMemory();
  else cfg.storageHold?.release();

  let eventFoldSuspended = false;
  let heartbeatTimer = null;
  let updateTimer = null;

  /**
   * The update timer (guide § Init Configuration, setUpdateSessionTimerDelay):
   * every sui seconds it saves the pending user profile changes and stores
   * the health check counters. Session updates run on the sessions plugin's
   * timer, and the heartbeat moves events into requests and sends them.
   */
  const startUpdateTimer = () => {
    if (updateTimer) return;
    const tick = () => {
      updateTimer = null;
      if (destroyed || halted) return;
      flushPendingUserData();
      healthCheck.save();
      updateTimer = sdkSetTimeout(tick, behaviorSettings.get('sui') * 1000);
    };
    updateTimer = sdkSetTimeout(tick, behaviorSettings.get('sui') * 1000);
  };
  const stopUpdateTimer = () => {
    if (updateTimer) { sdkClearTimeout(updateTimer); updateTimer = null; }
  };
  const startHeartbeat = () => {
    if (heartbeatTimer) return;
    const tick = () => {
      if (destroyed) return;
      if (cfg.disableHeartbeatEventFold !== true && cfg.testModeEq !== true && !eventFoldSuspended) {
        try { eventQueue.flush(behaviorSettings.get('eqs')); }
        catch (e) { logger.error('heartbeat event-fold error', e); }
      }
      if (behaviorSettings.get('networking') !== false) {
        requestQueue.drainOnce().catch((e) => logger.error('heartbeat error', e));
      }
      if (!destroyed) heartbeatTimer = sdkSetTimeout(tick, cfg.heartbeatMs);
    };
    heartbeatTimer = sdkSetTimeout(tick, 1);
  };

  const makeCtx = (plugin, requiresMet) => ({
    logger: MODULE_TAG[plugin.name] ? logger.child(MODULE_TAG[plugin.name]) : logger,
    request: builder,
    queue: {
      push: (r) => requestQueue.push(r),
      hold: (maxMs) => requestQueue.hold(maxMs),
      releaseHold: () => requestQueue.releaseHold(),
      patchQueuedMetrics: (fields) => requestQueue.patchQueuedMetrics(fields),
    },
    events: eventQueue,
    onFlushPendingUserData: registerPendingUserDataFlusher,
    eventMetadata,
    startedAt: constructedAt,
    callTime: () => (typeof cfg.callTimeMs === 'number' ? cfg.callTimeMs : Date.now()),
    bus,
    onFlush:                  (cb) => bus.on(BusEvent.FLUSH, cb),
    onConsentWillChange:      (cb) => bus.on(BusEvent.CONSENT_WILL_CHANGE, cb),
    onConsentChanged:         (cb) => bus.on(BusEvent.CONSENT_CHANGED, cb),
    onDeviceIdChanged:        (cb) => bus.on(BusEvent.DEVICE_ID_CHANGED, cb),
    onBeforeDeviceIdChange:   (cb) => bus.on(BusEvent.DEVICE_ID_WILL_CHANGE, cb),
    onHalt:                   (cb) => bus.on(BusEvent.HALT, cb),
    onResume:                 (cb) => bus.on(BusEvent.RESUME, cb),
    onDestroy:                (cb) => bus.on(BusEvent.DESTROY, cb),
    onBehaviorSettingsChanged:(cb) => bus.on(BusEvent.SBS_CHANGED, cb),
    onSessionBegan:           (cb) => bus.on(BusEvent.SESSION_BEGAN, cb),
    onReady:                  (cb) => {
      if (isReady) { Promise.resolve().then(cb); return () => {}; }
      return bus.on(BusEvent.READY, cb);
    },
    consent: consentMgr,
    health: {
      usage: (area, method) => healthCheck.recordUsage(area, method),
      code: (code, area) => healthCheck.recordLogCode(code, area),
    },
    deviceId: deviceIdMgr,
    storage: cfg.storage,
    behaviorSettings,
    tracking,
    direct,
    shared: sharedPart,
    requiresMet,
  });

  const client = {};
  Object.defineProperty(client, '_internals', { value: { logger, logGathering, behaviorSettings, started: !notStarted }, enumerable: false });
  Object.defineProperty(client, 'appKey', { get: () => cfg.appKey, set() { throw new Error('client.appKey is read-only'); } });
  Object.defineProperty(client, 'storageAppKey', { get: () => storageAppKey });
  Object.defineProperty(client, 'deviceId', { get: () => deviceIdMgr.current().id });
  Object.defineProperty(client, 'deviceIdType', { get: () => deviceIdMgr.current().type });
  Object.defineProperty(client, 'config', { get: () => Object.freeze({ ...cfg }) });
  Object.defineProperty(client, 'ready', { get: () => ready });
  Object.defineProperty(client, 'isOptedOut', { get: () => tracking.isOptedOut() });

  /**
   * Run a call that was made earlier, for example before init, with the time
   * it was made: the events it records and the timers it starts carry that
   * time.
   * @param {number} timeMs - when the call was made, in milliseconds since epoch
   * @param {Function} run - the call
   * @returns {any} what the call returns
   */
  client._withCallTime = (timeMs, run) => {
    const previous = cfg.callTimeMs;
    cfg.callTimeMs = typeof timeMs === 'number' && timeMs > 0 ? timeMs : undefined;
    try { return run(); } finally { cfg.callTimeMs = previous; }
  };

  client.use = (plugin) => {
    if (plugin && pluginRegistry.some((p) => p.name === plugin.name)) {
      logger.debug(`use, the plugin:[${plugin.name}] is already installed; ignored`);
      return client;
    }
    const missingDep = plugin.requires?.length
      ? plugin.requires.find(r => !pluginRegistry.some(p => p.name === r))
      : null;
    const requiresMet = !missingDep;
    pluginRegistry.push(plugin);
    if (plugin.consentFeatures) consentMgr.register(plugin.consentFeatures);
    if (!requiresMet) {
      logger.warn(`plugin '${plugin.name}' requires '${missingDep}' which is not registered. Functionality disabled.`);
    }
    const ctx = makeCtx(plugin, requiresMet);
    pluginApi[plugin.name] = plugin.install(client, ctx);
    Object.defineProperty(client, plugin.name, { configurable: true, enumerable: true, get: () => pluginApi[plugin.name] });
    if (plugin.name.includes('-')) {
      const camelName = plugin.name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      Object.defineProperty(client, camelName, { configurable: true, enumerable: true, get: () => pluginApi[plugin.name] });
    }
    return client;
  };

  client.has = (name) => pluginRegistry.some(p => p.name === name);
  client.get = (name) => pluginApi[name];

  client.giveConsent   = (f) => consentMgr.giveConsent(f);
  client.removeConsent = (f) => consentMgr.removeConsent(f);
  client.hasConsent    = (f) => givenConsent.has(f);
  /**
   * The consent state: of one feature or group when a name is given,
   * otherwise the list of features that have consent.
   * @param {string} [feature]
   * @returns {boolean | string[]} the state of the feature, or the features that have consent
   */
  client.getConsent    = (feature) => (typeof feature === 'string' ? givenConsent.has(feature) : givenConsent.getConsent());
  /** Give consent for every feature. */
  client.giveConsentAll = () => { consentMgr.giveConsent('all'); };
  /** Remove consent for every feature. */
  client.removeConsentAll = () => { consentMgr.removeConsent('all'); };
  client.setConsent = (f, given) => consentMgr.setConsent(f, given);
  client.createFeatureGroup = (name, features) => consentMgr.createFeatureGroup(name, features);
  client.setConsentFeatureGroup = (name, given) => consentMgr.setConsentFeatureGroup(name, given);
  client.checkAllConsent = () => consentMgr.checkAllConsent();

  client.setID = (id)         => deviceIdMgr.setID(id);
  client.changeDeviceID = (id, opts) => deviceIdMgr.changeDeviceID(id, opts);
  client._overrideDeviceId = (raw, type) => deviceIdMgr.overrideId(raw, type);
  const typeOfNumeric = (n) => Object.keys(DEVICE_ID_TYPE_TO_NUMERIC).find((type) => DEVICE_ID_TYPE_TO_NUMERIC[type] === n);
  /**
   * What this tab does when the page or another tab of the site changes
   * (countly-sdk-js tab handover), for the browser entries to call.
   */
  client._tabs = {
    hidden: () => requestQueue.tabHidden(),
    visible: () => requestQueue.tabVisible(),
    pageShow: (persisted) => requestQueue.pageShow(persisted),
    sharedChanged: () => requestQueue.sharedChanged(),
    /**
     * Another tab is about to change the device ID or the profile: leave
     * what this tab has not sent, and on a device ID change take the new ID
     * and hold back for a moment, so that change reaches the server first.
     * @param {{ id?: string, t?: number }} signal
     */
    otherTabChange: (signal) => {
      if (destroyed || halted) return;
      requestQueue.leaveForChangingTab().catch(() => { /* kept in the tab */ });
      if (signal && typeof signal.id === 'string' && signal.id && signal.id !== deviceIdMgr.current().id) {
        deviceIdMgr.overrideId(signal.id, typeOfNumeric(signal.t));
        requestQueue.pauseForOtherTab();
      }
    },
    /**
     * Another tab stored another device ID, as an older SDK version does
     * without a signal: what this tab has not sent goes out first, under the
     * previous device ID.
     * @param {string} id
     */
    deviceIdStored: (id) => {
      if (destroyed || halted) return;
      if (id !== deviceIdMgr.current().id) {
        requestQueue.leaveForChangingTab().catch(() => { /* kept in the tab */ });
        requestQueue.pauseForOtherTab();
      }
      deviceIdMgr.overrideId(id);
    },
    /**
     * Another tab stored the type of its device ID.
     * @param {number} numeric - the numeric device ID type
     */
    deviceIdTypeStored: (numeric) => {
      const type = typeOfNumeric(numeric);
      if (destroyed || halted || !type || type === deviceIdMgr.current().type) return;
      deviceIdMgr.overrideId(deviceIdMgr.current().id, type);
    },
  };
  client.onFlushPendingUserData = registerPendingUserDataFlusher;
  /**
   * Keep what the page holds when it is left: the pending user profile
   * changes are saved into the request queue first (guide § User Profiles:
   * save when the page is left, also while no session is tracked), then the
   * queues and the health check counters are stored.
   */
  client._persistQueuesNow = () => {
    flushPendingUserData();
    Promise.resolve(requestQueue.leave()).catch(() => { /* best-effort */ });
    eventQueue.pausePersist();
    healthCheck.save();
  };
  client._drainQueueOnce = () => Promise.resolve(requestQueue.drainOnce()).catch(() => { /* logged via bus */ });
  client._journeyDrain = (onRequestSent) =>
    Promise.resolve(requestQueue.drainForJourney(onRequestSent)).catch(() => false);

  client.enableOfflineMode = () => {
    logger.info('enableOfflineMode, enabling offline mode');
    if (deviceIdMgr.isTemporary()) {
      logger.warn('enableOfflineMode, already in offline mode; ignoring');
      return;
    }
    deviceIdMgr.enterTemporaryIdMode();
    cfg.offlineMode = true;
    client.content?.exitContentZone?.();
  };
  client.disableOfflineMode = async (newId) => {
    logger.info(`disableOfflineMode, disabling offline mode${newId ? `, changing id to:[${newId}]` : ''}`);
    if (!deviceIdMgr.isTemporary() && cfg.offlineMode !== true) {
      logger.warn('disableOfflineMode, SDK was not in offline mode; ignoring');
      return;
    }
    cfg.offlineMode = false;
    if (deviceIdMgr.isTemporary()) {
      if (typeof newId === 'string' && newId.length > 0) {
        deviceIdMgr.exitTemporaryIdMode(newId);
      } else {
        await deviceIdMgr.exitTemporaryIdModeFromStorage();
      }
    }
    if (behaviorSettings.get('ecz')) {
      client.content?._enterBySdk?.();
    }
  };

  /**
   * Runtime toggle of the request-queue hold (legacy `test_mode_rq(value)` —
   * CountlyClass.js#test_mode_rq sets `this.test_mode = value`). The queue
   * accumulates while held and resumes draining when released; direct sends
   * (health-check / server-config) are unaffected, exactly like init-time
   * `testMode`.
   * @param {boolean} value
   */
  client.setTestMode = (value) => {
    cfg.testMode = value === true;
  };

  /**
   * Stop recording and sending anything for this visitor. Events and requests
   * are dropped at enqueue, queued data is held, and every direct server call
   * is refused. The choice is persisted so it survives a reload. Reversed by
   * `optIn()`.
   */
  client.optOut = () => {
    tracking.optOut();
    bus.emit(BusEvent.OPTED_OUT);
  };

  /**
   * Lift a previous `optOut()`. A construction-time `ignoreVisitor` block (bot
   * detection, heatmap preview) is not affected. Server-config and health-check
   * sends that were skipped at start-up run once tracking is allowed again.
   */
  client.optIn = () => {
    tracking.optIn();
    bus.emit(BusEvent.OPTED_IN);
  };

  /**
   * Keep the periodic heartbeat from folding buffered events into requests for
   * the rest of this client's life. Host adapters call this on page teardown,
   * after their own final flush, so the unload sequence matches the legacy SDK.
   */
  client.suspendEventFold = () => { eventFoldSuspended = true; };

  /**
   * Change the server URL at runtime. Mutates `cfg.url` in place — the
   * `client.config` getter and downstream consumers (request transport,
   * SBS, plugins reading `client.config.url`) pick up the new value on
   * their next read. The new server is caught up: the consent state is sent
   * again while consent is required, the behavior settings are fetched, and
   * SERVER_URL_CHANGED lets features such as remote config download again.
   *
   * Only an absolute http or https URL is accepted; anything else is ignored
   * with an error log. Trailing slashes are removed.
   *
   * @param {string} newUrl
   */
  client.changeServerUrl = (newUrl) => {
    logger.info(`changeServerUrl, changing the server url to:[${newUrl}]`);
    if (!isHttpUrl(newUrl)) {
      logger.error(`changeServerUrl, the url must be an absolute http or https url; the change is ignored:[${newUrl}]`);
      logger.code('e102');
      return;
    }
    const trimmed = newUrl.replace(/\/+$/, '');
    if (cfg.url === trimmed) return;
    logger.info('changeServerUrl, updating server url', { from: cfg.url, to: trimmed });
    cfg.url = trimmed;
    requestQueue.resetFailCooldown();
    if (consentMgr.isRequired()) scheduleConsentState();
    if (!cfg.disableSBSUpdates) {
      Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
    }
    bus.emit(BusEvent.SERVER_URL_CHANGED, { url: trimmed });
  };

  /**
   * Change the app key at runtime (guide § Changing the App Key). First the
   * previous app is closed with its key: the running views stop, the pending
   * events and user profile changes are queued and the running session ends.
   * Then new requests carry the new key, a session begins for the new app if
   * one was running, and the new app is caught up: the consent state is sent
   * again while consent is required, the behavior settings are fetched, and
   * APP_KEY_CHANGED lets features drop what belongs to the previous app.
   * Queued requests keep their key (see the queue operations). The device ID,
   * consent, server URL and stored data stay; the storage stays under the
   * app key of the config. Kept in memory only.
   *
   * An empty key, a key that is not text and "YOUR_APP_KEY" are ignored with
   * an error log; the current key is ignored silently.
   *
   * @param {string} newAppKey
   */
  client.changeAppKey = (newAppKey) => {
    logger.info(`changeAppKey, changing the app key to:[${newAppKey}]`);
    if (typeof newAppKey !== 'string' || !newAppKey.length || newAppKey === 'YOUR_APP_KEY') {
      logger.error(`changeAppKey, the app key must be a non-empty string other than YOUR_APP_KEY; the change is ignored:[${newAppKey}]`);
      logger.code('e103');
      return;
    }
    if (newAppKey === cfg.appKey) {
      logger.debug('changeAppKey, the app key is the current one; nothing changes');
      return;
    }
    if (destroyed || halted) return;
    const before = cfg.appKey;
    try {
      flushConsentState();
      bus.emit(BusEvent.APP_KEY_WILL_CHANGE);
      eventQueue.flush();
      flushPendingUserData();
      bus.emit(BusEvent.END_SESSION_FOR_APP_KEY_CHANGE);
    } catch (e) { logger.error('changeAppKey, closing the previous app failed', e); }
    cfg.appKey = newAppKey;
    bus.emit(BusEvent.APP_KEY_CHANGED, { before, after: newAppKey });
    if (consentMgr.isRequired()) scheduleConsentState();
    if (!cfg.disableSBSUpdates) {
      Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
    }
  };

  /**
   * App version for the health check: the metrics plugin's overridden value
   * when there is one, otherwise the configured one.
   * @returns {string|undefined}
   */
  const healthCheckAppVersion = () => {
    const snap = client.metrics?.snapshot?.();
    if (snap && snap.appVersion !== undefined) return snap.appVersion;
    return cfg.appVersion;
  };

  /**
   * Send the health check as an immediate /i request, at most once per SDK
   * lifecycle. Not sent when disabled or while the visitor is opted out; in
   * offline mode it waits until offline mode ends; while the server turned
   * networking off it is skipped and the counters wait for the next start.
   * Carries metrics with only _app_version, and only with the "metrics"
   * consent. The reported amounts leave the counters only after a 2xx answer
   * with "result". Logs below warning level only, because warnings and errors
   * are what the health check counts.
   * @returns {Promise<void>}
   */
  client.sendHealthCheck = async () => {
    if (cfg.disableHealthCheck === true || hcSent) return;
    if (tracking.blocked()) return;
    if (cfg.offlineMode === true) {
      hcDeferred = true;
      return;
    }
    hcSent = true;
    if (behaviorSettings.get('networking') === false) {
      logger.debug('sendHealthCheck, networking is turned off by the server; the counters wait for the next start');
      return;
    }
    const snapshot = healthCheck.snapshot();
    const fields = { hc: JSON.stringify(snapshot) };
    const appVersion = healthCheckAppVersion();
    if (appVersion !== undefined && consentMgr.has('metrics')) {
      fields.metrics = { _app_version: appVersion };
    }
    const envelope = builder.build(fields, {
      deviceId: () => deviceIdMgr.current().id,
      serverLimits: limits,
    });
    let result;
    try {
      const stamped = await stamper(envelope, requestQueue.length());
      const envUrl = envelope.url;
      const isAbsolute = typeof envUrl === 'string' && /^https?:\/\//i.test(envUrl);
      const fullUrl = (!isAbsolute && cfg.url) ? `${cfg.url}${envUrl}` : envUrl;
      const wire = stamped[WIRE_KEY];
      const wait = requestQueue.whenMayProceed(stamped.device_id);
      if (wait) await wait;
      result = await cfg.transport.send({ url: fullUrl, method: envelope.method, payload: stamped, functionName: '[healthCheck]', timeoutMs: cfg.requestTimeoutMs, ...(wire !== undefined ? { wire } : {}) });
    } catch (e) {
      logger.debug(`sendHealthCheck, the health check could not be sent; the counters are kept:[${e && e.message ? e.message : e}]`);
      return;
    }
    if (result && isResponseValidStrict(result.status, result.body)) {
      await healthCheck.clearSentValues(snapshot);
    } else {
      logger.debug(`sendHealthCheck, the health check was not accepted, status:[${result ? result.status : 'none'}]; the counters are kept`);
    }
  };

  client.flush = async () => {
    logger.info('flush, flushing the request queue');
    await ready;
    requestQueue.releaseHold();
    flushPendingUserData();
    bus.emit(BusEvent.FLUSH);
    let attempts = 0;
    const maxAttempts = 1000;
    while (requestQueue.length() > 0) {
      if (cfg.offlineMode || cfg.testMode || tracking.blocked()) break;
      if (backoff.isPaused()) {
        logger.info('flush paused due to backoff; remaining envelopes will drain on next heartbeat');
        break;
      }
      if (requestQueue.isFailCooldown()) {
        logger.info('flush paused due to fail cooldown; remaining envelopes will drain on next heartbeat');
        break;
      }
      await requestQueue.drainOnce();
      if (++attempts > maxAttempts) {
        logger.warn('flush bail: exceeded max attempts');
        break;
      }
    }
  };
  /**
   * Delete every stored value of this instance (keys under its app key).
   * @returns {Promise<void>}
   */
  const deleteInstanceStorage = async () => {
    try { await requestQueue.removeTabCopy(); } catch { /* best-effort */ }
    if (typeof cfg.storage.keys !== 'function') return;
    try {
      const keys = await cfg.storage.keys(`countly:${storageAppKey}:`);
      for (const key of keys || []) await cfg.storage.remove(key);
    } catch (e) {
      logger.debug(`halt, the stored data could not be deleted:[${e && e.message ? e.message : e}]`);
    }
  };

  /**
   * Delete every stored value of this instance at once, with a storage that
   * lists and removes its keys synchronously.
   * @returns {boolean} false when the storage can't do it at once
   */
  const deleteInstanceStorageNow = () => {
    const store = cfg.storage;
    if (typeof store.keysSync !== 'function' || typeof store.removeSync !== 'function') return false;
    requestQueue.removeTabCopy().catch(() => { /* best-effort */ });
    try {
      for (const key of store.keysSync(`countly:${storageAppKey}:`) || []) store.removeSync(key);
    } catch (e) {
      logger.debug(`halt, the stored data could not be deleted:[${e && e.message ? e.message : e}]`);
    }
    return true;
  };

  /**
   * Test-only reset (guide § Halt): stops every timer, sends nothing, drops
   * the unsent events and requests and deletes everything this instance
   * stored. Other instances keep their storage.
   */
  client.halt = () => {
    logger.warn('halt, this call is meant for tests: the SDK stops and deletes the data it has not sent');
    halted = true;
    bus.emit(BusEvent.HALT);
    requestQueue.halt();
    if (heartbeatTimer) { sdkClearTimeout(heartbeatTimer); heartbeatTimer = null; }
    stopUpdateTimer();
    behaviorSettings.stopAutoRefresh();
    eventQueue.clear();
    requestQueue.clearAll();
    eventQueue.pausePersist();
    consentMgr.reset();
    eventMetadata.reset();
    healthCheck.reset();
    backoff.reset();
    // deleted before halt returns where the storage allows it, so the deletion can't remove what an instance started right after stores
    if (deleteInstanceStorageNow()) return;
    Promise.resolve(requestQueue.flushPersist())
      .then(deleteInstanceStorage)
      .catch(() => { /* best-effort */ });
  };
  client.resume = () => {
    halted = false;
    requestQueue.resume();
    bus.emit(BusEvent.RESUME);
    if (!destroyed && cfg.disableHeartbeat !== true) {
      startHeartbeat();
      startUpdateTimer();
    }
    if (!destroyed && !cfg.disableSBSUpdates) behaviorSettings.startAutoRefresh();
  };

  /**
   * Discard every queued event AND every queued /i request without
   * sending them. Per SDK Development Guide § Queue Operations:
   * "Clears both the request queue and event queue. All pending data is
   * discarded. Started timed events are not affected."
   *
   * Distinct from `client.flush()` which DRAINS the queues (sends pending
   * data); flushQueues clears them.
   */
  /**
   * Internal testing hook: in-memory snapshots of both queues. Used by the
   * legacy shim's `Countly._internals.getLocalQueues()` and the cypress
   * harness to inspect live queue state without racing the debounced
   * persist. `rq` are raw structured envelopes; the legacy layer maps them
   * to the flat wire shape.
   */
  client.snapshotQueues = () => ({ eq: eventQueue.snapshot(), rq: requestQueue.snapshot() });

  client.flushQueues = () => {
    logger.info('flushQueues, discarding the queued events and requests');
    eventQueue.clear();
    requestQueue.clearAll();
  };

  /**
   * Queue operation: give every queued request the current app key, so
   * that requests stored for another app key go to the current app.
   */
  client.replaceAllAppKeysInQueueWithCurrentAppKey = () => {
    logger.info(`replaceAllAppKeysInQueueWithCurrentAppKey, giving the queued requests the app key:[${cfg.appKey}]`);
    requestQueue.rewriteAppKey(cfg.appKey);
  };

  /**
   * Queue operation: drop every queued request stored for another app key.
   */
  client.removeDifferentAppKeysFromQueue = () => {
    logger.info(`removeDifferentAppKeysFromQueue, removing the queued requests of app keys other than:[${cfg.appKey}]`);
    requestQueue.removeDifferentAppKeys(cfg.appKey);
  };

  /**
   * Queue operation: enqueue a raw /i request with arbitrary
   * caller-supplied fields. Useful for migration scripts that need to
   * replay legacy SDK envelopes verbatim. Bypasses every plugin gate;
   * only honours requireConsent (the spec mandates that gate).
   *
   * @param {Record<string, any>} fields
   */
  /**
   * Queue a custom request with the given parameters plus the SDK's common
   * parameters and dr=1. Keys the SDK sets itself are removed with a warning;
   * a map that is empty, or empty without them, is ignored with a warning.
   * The values are sent as given, without the internal limits.
   * @param {Record<string, any>} fields
   */
  client.addDirectRequest = (fields) => {
    logger.info('addDirectRequest, adding a direct request');
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      logger.warn('addDirectRequest, the request parameters must be an object; the call is ignored');
      logger.code('w700');
      return;
    }
    if (!consentMgr.has('events') && consentMgr.getConsent().length === 0) {
      logger.info('addDirectRequest, requireConsent set + no consents given; call ignored');
      return;
    }
    const params = {};
    const removed = [];
    for (const [key, value] of Object.entries(fields)) {
      if (DIRECT_REQUEST_RESERVED_KEYS.has(key)) removed.push(key);
      else params[key] = value;
    }
    if (removed.length) logger.warn(`addDirectRequest, reserved keys are removed:[${removed.join(', ')}]`);
    if (!Object.keys(params).length) {
      logger.warn('addDirectRequest, there are no request parameters to send; the call is ignored');
      logger.code('w700');
      return;
    }
    params.dr = 1;
    requestQueue.push(builder.build(params, {
      deviceId: () => deviceIdMgr.current().id,
      serverLimits: limits,
    }));
  };

  client.destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    bus.emit(BusEvent.DESTROY);
    if (heartbeatTimer) { sdkClearTimeout(heartbeatTimer); heartbeatTimer = null; }
    stopUpdateTimer();
    behaviorSettings.stopAutoRefresh();
    await requestQueue.destroy();
    await eventQueue.destroy();
    eventQueue.unsubscribe();
    cfg.transport.destroy?.();
    cfg.storage.destroy?.();
    bus.clearAll();
  };

  /**
   * Add custom HTTP headers to the following requests, for example to rotate
   * a token (guide § Init Configuration). Values must be text; other entries
   * are left out with a warning. Header values are never logged.
   * @param {Record<string, string>} headers
   */
  client.addCustomNetworkRequestHeaders = (headers) => {
    const names = headers && typeof headers === 'object' && !Array.isArray(headers) ? Object.keys(headers) : [];
    logger.info(`addCustomNetworkRequestHeaders, adding headers:[${names.join(', ')}]`);
    if (!names.length) {
      logger.warn('addCustomNetworkRequestHeaders, the headers must be a non-empty object; the call is ignored');
      logger.code('w700');
      return;
    }
    const valid = {};
    for (const name of names) {
      if (name && typeof headers[name] === 'string') valid[name] = headers[name];
      else {
        logger.warn(`addCustomNetworkRequestHeaders, the value of header:[${name}] must be text; it is left out`);
        logger.code('w700');
      }
    }
    const raw = cfg.transport;
    if (typeof raw.addHeaders !== 'function') {
      logger.warn('addCustomNetworkRequestHeaders, the transport in use takes no runtime headers; the call is ignored');
      return;
    }
    raw.addHeaders(valid);
  };

  client.on  = (event, handler) => bus.on(event, handler);
  client.off = (event, handler) => bus.off(event, handler);

  cfgLog.info(`initialize, SDK name:[${cfg.sdkName}], version:[${cfg.sdkVersion}]`);
  cfgLog.info(`initialize, app_key:[${cfg.appKey}], url:[${cfg.url}]`);
  cfgLog.info(`initialize, device_id:[${cfg.deviceId}]`);
  cfgLog.info(`initialize, require_consent is enabled:[${cfg.requireConsent}]`);
  cfgLog.info(`initialize, forced post method for all requests:[${cfg.forcePost}]`);
  cfgLog.info(`initialize, queue_size set to:[${behaviorSettings.get('rqs') ?? cfg.maxQueueSize}] items max`);
  cfgLog.info(`initialize, max event batch size set to:[${cfg.maxEventBatchSize}]`);
  cfgLog.info(`initialize, fail_timeout set to:[${cfg.failTimeoutMs}] milliseconds after a failed connection`);
  cfgLog.info(`initialize, interval for heartbeats set to:[${cfg.heartbeatMs}] milliseconds`);
  cfgLog.info(`initialize, maxKeyLength set to:[${behaviorSettings.get('lkl')}] characters`);
  cfgLog.info(`initialize, maxValueSize set to:[${behaviorSettings.get('lvs')}] characters`);
  cfgLog.info(`initialize, maxSegmentationValues set to:[${behaviorSettings.get('lsv')}] key/value pairs`);
  cfgLog.info(`initialize, maxBreadcrumbCount for custom logs set to:[${behaviorSettings.get('lbc')}] entries`);
  cfgLog.info(`initialize, maxStackTraceLinesPerThread set to:[${behaviorSettings.get('ltlpt')}] lines`);
  cfgLog.info(`initialize, maxStackTraceLineLength set to:[${behaviorSettings.get('ltl')}] characters`);
  cfgLog.info(`initialize, temporary device id mode:[${cfg.offlineMode}]`);
  cfgLog.info(`initialize, clearStoredId flag set to:[${cfg.clearStoredID}]`);
  cfgLog.info(`initialize, salt given:[${!!cfg.salt}]`);
  cfgLog.info(`initialize, offline_mode:[${cfg.offlineMode}], user info won't be sent to the servers`);
  if (cfg.testMode) cfgLog.warn(`initialize, test_mode:[${cfg.testMode}], request queue won't be processed`);
  // as in countly-sdk-js, the consent of the init config is in force when init returns, so the calls made right after init are not ignored
  giveInitialConsent(true);
  cfgLog.info(`initialize, Countly initialized: app_key:[${cfg.appKey}], url:[${cfg.url}]`);

  return client;
}

export { ClientEvent };
