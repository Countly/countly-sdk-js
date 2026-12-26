import { BusEvent, CONSENT_FEATURES, TEMPORARY_ID_VALUE } from '../../core/constants.js';
import { holdWrites } from './held-writes.js';

/** The features that work with answers of the server. They wait for the decision, as they have nothing to record before. */
const SERVER_FEATURES = ['remote-config', 'content', 'feedback', 'star-rating', 'push'];
const records = (feature) => SERVER_FEATURES.indexOf(feature) === -1;

/**
 * Puts the mode around the parts of a client that was just built.
 * @param {{ hold: () => void, release: () => void, drop: () => void }} writes - what the page writes to the storage
 * @param {Record<string, any>} parts - the parts of the client, see the end of `createClient` in the core
 */
function connect(writes, { cfg, client, bus, logger, consent, requestQueue, eventQueue, healthCheck, behaviorSettings, flushUserData, sendDeferred, sendConsentState }) {
  /** The consent that was given, without what the mode allows. */
  const given = { ...consent };
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  const decided = cfg.giveAllConsents === true;
  let undecided = given.isRequired() && !decided;
  let resetting = false;
  /** @type {boolean | null} the answer of a call made while consent is not required, which the script-tag API remembers */
  let answerInAdvance = null;
  /** @type {Array<any> | null} the requests that are kept in memory */
  let kept = null;

  requestQueue.keep = (envelope) => {
    if (!kept) return false;
    kept.push(envelope);
    if (kept.length > behaviorSettings.get('rqs')) {
      kept.shift();
      logger.warn('processRequestQueue, too many requests wait for the consent of the visitor; dropping the oldest');
      logger.code('w310');
    }
    return true;
  };
  const { snapshot, clearAll, patchQueuedMetrics, rewriteDeviceId, rewriteAppKey, removeDifferentAppKeys, hasUnsentMerge } = requestQueue;
  const payloads = () => (kept || []).map((envelope) => envelope.payload);
  Object.assign(requestQueue, {
    snapshot: () => snapshot().concat(kept || []),
    clearAll() {
      clearAll();
      if (kept) kept = [];
    },
    patchQueuedMetrics(fields) {
      patchQueuedMetrics(fields);
      patchQueuedMetrics(fields, kept || []);
    },
    rewriteDeviceId(id, type) {
      rewriteDeviceId(id, type);
      for (const payload of payloads()) {
        if (payload.device_id !== TEMPORARY_ID_VALUE || !id) continue;
        payload.device_id = id;
        if (type !== undefined) payload.t = type;
      }
    },
    rewriteAppKey(appKey) {
      rewriteAppKey(appKey);
      for (const payload of payloads()) if (payload.app_key !== undefined && appKey) payload.app_key = appKey;
    },
    removeDifferentAppKeys(appKey) {
      const before = payloads().length;
      if (kept) kept = kept.filter(({ payload }) => payload.app_key === undefined || payload.app_key === appKey);
      return removeDifferentAppKeys(appKey) + before - payloads().length;
    },
    hasUnsentMerge: () => hasUnsentMerge() || payloads().some((payload) => payload.old_device_id),
  });

  /**
   * Keep what is recorded from now on in memory. The events recorded before go into a request, which is sent as usual.
   * @param {boolean} [running] - false at the start of the page
   */
  const keepInMemory = (running = true) => {
    if (running || eventQueue.length()) {
      eventQueue.flush();
      eventQueue.pausePersist();
    }
    kept = [];
    writes.hold();
    logger.info('the visitor has not decided about the consent yet; what is recorded stays in memory and is not sent');
  };

  let ready = false;
  bus.on(BusEvent.READY, () => { ready = true; });
  /** Ask the server for what the features waited for. */
  const catchUp = () => {
    if (ready && !sendDeferred() && !cfg.disableSBSUpdates) Promise.resolve(behaviorSettings.fetchNow()).catch(() => { /* logged via bus */ });
  };

  /** The visitor accepted: store what was recorded and send it. */
  const storeAndSend = () => {
    logger.info('the visitor gave the consent; what was recorded before is stored and sent');
    flushUserData();
    undecided = false;
    writes.release();
    const requests = kept || [];
    kept = null;
    requests.forEach((envelope) => requestQueue.push(envelope));
    catchUp();
  };

  /** Make the features forget what they hold. */
  const resetFeatures = () => {
    resetting = true;
    try {
      if (given.getConsent().length && given.isRequired()) {
        given.clearAllSilently('tempConsent');
        return;
      }
      const change = { before: given.getRegistered().filter(records), after: [], silent: true, source: 'tempConsent' };
      bus.emit(BusEvent.CONSENT_WILL_CHANGE, change);
      bus.emit(BusEvent.CONSENT_CHANGED, change);
    } finally { resetting = false; }
  };

  /** Delete what was recorded. */
  const forget = () => {
    logger.info('the visitor did not give the consent; what was recorded is deleted');
    writes.drop();
    resetFeatures();
    eventQueue.clear();
    kept = null;
    healthCheck.reset();
  };

  const refuse = () => {
    undecided = false;
    forget();
    bus.emit(BusEvent.CONSENT_REFUSED);
    sendConsentState();
    catchUp();
  };

  /**
   * Whether a consent call names every feature.
   * @param {string | string[]} input
   * @returns {boolean}
   */
  const namesAll = (input) => {
    if (input === 'all') return true;
    const names = new Set();
    for (const name of Array.isArray(input) ? input : [input]) (groups.get(name) || [name]).forEach((feature) => names.add(feature));
    return CONSENT_FEATURES.every((feature) => names.has(feature));
  };

  const decide = (fn, input) => {
    if (!namesAll(input)) {
      logger.warn(`${fn}, with enableTempConsentMode consent is given or removed for all features at once, with giveAllConsents or removeAllConsents; the call is ignored`);
      logger.code('w402');
      return;
    }
    const gives = fn === 'giveConsent';
    if (!given.isRequired() && cfg.webSdkRules === true) answerInAdvance = gives;
    if (undecided && !gives) {
      refuse();
      return;
    }
    if (undecided) storeAndSend();
    given[fn]('all');
  };

  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ merge } = {}) => {
    if (merge !== false) return;
    answerInAdvance = null;
    if (!given.isRequired()) return;
    if (undecided) forget();
    else resetFeatures();
    undecided = true;
    keepInMemory();
  });

  Object.assign(consent, {
    /**
     * Whether a feature may work: with its consent, or before the decision
     * when it only records.
     * @param {string} feature - a feature or a group
     * @returns {boolean}
     */
    has(feature) {
      if (resetting) return false;
      return undecided ? (groups.get(feature) || [feature]).every(records) : given.has(feature);
    },
    isUndecided: () => undecided,
    createFeatureGroup(name, features) {
      given.createFeatureGroup(name, features);
      if (Array.isArray(features)) groups.set(name, features);
    },
    giveConsent: (input) => decide('giveConsent', input),
    removeConsent: (input) => decide('removeConsent', input),

    /**
     * Turn the consent requirement on or off, as the server does with "cr".
     * @param {boolean} value
     */
    setRequired(value) {
      const want = value === true;
      if (want === given.isRequired()) return;
      if (!want) {
        if (undecided) storeAndSend();
        given.setRequired(false);
        return;
      }
      undecided = answerInAdvance === null && !decided;
      given.setRequired(true);
      if (undecided) keepInMemory();
      else if (answerInAdvance !== false && !given.getConsent().length) given.giveConsent('all');
    },
  });
  client.hasConsent = given.has;
  client.getConsent = (feature) => (typeof feature === 'string' ? given.has(feature) : given.getConsent());

  if (undecided) keepInMemory(false);
  else writes.release();
}

/**
 * The temporary consent mode (guide § User Consent). An app that uses it
 * passes this function to `createClient` as the `enableTempConsentMode`
 * option; an app that leaves it out keeps its code out of the page.
 *
 * While consent is required and the visitor has neither accepted nor refused,
 * the features that record work as with consent, and what they record stays in
 * memory. Only a call for all features decides: accepting stores and sends
 * what was recorded, refusing deletes it. A device ID change without merge
 * brings another visitor, who has not decided yet.
 *
 * @param {any} backend - the storage of the page
 * @returns {{ backend: any, connect: (parts: Record<string, any>) => void }} the storage to use in its place, and what
 *   the client calls with its parts once it is built
 */
export function enableTempConsentMode(backend) {
  const writes = holdWrites(backend);
  return { backend: writes.backend, connect: (parts) => connect(writes, parts) };
}
