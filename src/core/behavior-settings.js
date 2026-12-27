import { BusEvent, TEMPORARY_ID_VALUE } from './constants.js';
import { chooseMethod } from './payload-encode.js';
import { applySalt } from './request-builder.js';
import { sdkSetTimeout, sdkClearTimeout } from './zone-free.js';

const bool = (v) => typeof v === 'boolean';
const whole = (min) => (v) => Number.isInteger(v) && v >= min;
const fraction = (v) => typeof v === 'number' && v > 0 && v <= 1;
const names = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const namesByKey = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(names);

/**
 * Every setting the SDK reads, with its default and the check of a valid
 * value (guide § SDK Behavior Settings, Storage).
 */
const SETTINGS = /* @__PURE__ */ Object.freeze({
  tracking: [true, bool],
  networking: [true, bool],
  rqs: [1000, whole(1)],
  eqs: [100, whole(1)],
  sui: [60, whole(1)],
  st: [true, bool],
  ast: [true, bool],
  crt: [true, bool],
  acr: [false, bool],
  lt: [true, bool],
  vt: [true, bool],
  avt: [false, bool],
  lkl: [128, whole(1)],
  lvs: [256, whole(1)],
  lsv: [100, whole(1)],
  lbc: [100, whole(1)],
  ltlpt: [30, whole(1)],
  ltl: [200, whole(1)],
  cet: [true, bool],
  ecz: [false, bool],
  czi: [30, whole(15)],
  cr: [false, bool],
  scui: [4, whole(1)],
  rcz: [true, bool],
  dort: [0, whole(0)],
  bom: [true, bool],
  bom_at: [10, whole(1)],
  bom_rqp: [0.5, fraction],
  bom_ra: [24, whole(1)],
  bom_d: [60, whole(1)],
  upcl: [100, whole(1)],
  eb: [[], names],
  ew: [[], names],
  upb: [[], names],
  upw: [[], names],
  sb: [[], names],
  sw: [[], names],
  esb: [{}, namesByKey],
  esw: [{}, namesByKey],
  jte: [[], names],
  jtv: [[], names],
});

const storageKey = (appKey) => `countly:${appKey}:sbs`;

/**
 * A list setting without its empty lists, which count as missing (guide
 * § SDK Behavior Settings, Listing Filters): an empty list is left out, and so
 * is every empty list of a per-event map.
 * @param {string} key - the setting key
 * @param {any} value - its valid value
 * @returns {any} the value, or undefined when no list is left
 */
const withoutEmptyLists = (key, value) => {
  const check = SETTINGS[key][1];
  if (check === names) return value.length ? value : undefined;
  if (check === namesByKey) {
    const kept = {};
    for (const [eventKey, list] of Object.entries(value)) if (list.length) kept[eventKey] = list;
    return Object.keys(kept).length ? kept : undefined;
  }
  return value;
};

/**
 * True for an answer in the server's format: an object with a numeric v, a
 * numeric t and an object c. Provided settings may leave out v and t.
 * @param {any} a
 * @param {boolean} strict
 * @returns {boolean}
 */
const isAnswer = (a, strict) => !!a && typeof a === 'object' && !Array.isArray(a)
  && !!a.c && typeof a.c === 'object' && !Array.isArray(a.c)
  && (!strict || (typeof a.v === 'number' && typeof a.t === 'number'));

/**
 * Whether a filter list names a key. Keys are cut to the key length limit
 * before they are filtered, so a longer name in the list also stands for what
 * the limit leaves of it.
 * @param {string[]} list
 * @param {string} key - as it is recorded
 * @param {number} maxKeyLength
 * @returns {boolean}
 */
export const listNames = (list, key, maxKeyLength) => list.some((name) => name === key
  || (typeof name === 'string' && name.length > maxKeyLength && name.slice(0, maxKeyLength) === key));

/**
 * Legacy #filterSegmentationByBehaviorSettings: prune an
 * event's segmentation by the SBS filter keys. Global pass first — blacklist
 * `sb` wins over whitelist `sw` — then the per-event-key pass: `esb[key]` wins
 * over `esw[key]`. The two passes COMBINE (an event-specific rule does not
 * re-admit a globally-pruned key). An empty list counts as missing, so a
 * whitelist next to an empty blacklist applies.
 *
 * @param {{ get: (k: string) => any, has?: (k: string) => boolean }} behaviorSettings
 * @param {string} eventKey
 * @param {Record<string, any>} segmentation
 * @returns {Record<string, any>} a filtered COPY (input untouched)
 */
export function filterSegmentationBySBS(behaviorSettings, eventKey, segmentation) {
  if (!segmentation || typeof segmentation !== 'object') return segmentation;
  const filtered = { ...segmentation };
  const has = (k) => (typeof behaviorSettings.has === 'function' ? behaviorSettings.has(k) : (behaviorSettings.get(k) || []).length > 0);
  const maxKeyLength = behaviorSettings.get('lkl');
  /** Keep the segments that a list names, or with `allow` false the other ones. */
  const keep = (list, allow) => {
    for (const segKey of Object.keys(filtered)) if (listNames(list, segKey, maxKeyLength) !== allow) delete filtered[segKey];
  };
  /** The list that a per-event setting has for this event. */
  const listFor = (lists) => lists && lists[Object.keys(lists).find((name) => listNames([name], eventKey, maxKeyLength))];

  const sb = behaviorSettings.get('sb');
  const sw = behaviorSettings.get('sw');
  if (has('sb')) keep(sb, false);
  else if (has('sw') && sw.length > 0) keep(sw, true);

  const specificBlacklist = listFor(behaviorSettings.get('esb'));
  if (Array.isArray(specificBlacklist)) {
    keep(specificBlacklist, false);
  } else {
    const specificWhitelist = listFor(behaviorSettings.get('esw'));
    if (Array.isArray(specificWhitelist) && specificWhitelist.length > 0) keep(specificWhitelist, true);
  }

  return filtered;
}

/**
 * SDK Behavior Settings: the settings in effect, the fetch from the server
 * and its storage. Each setting is taken, in this order, from the server
 * answer in use (the stored answer, or the provided settings while nothing is
 * stored), the developer's config, and the SDK default. Values of the wrong
 * type or out of range are ignored with a warning at every layer.
 *
 * @param {Object} opts
 * @param {Record<string, any>} [opts.developer] - the developer's config values, by setting key
 * @param {{ c: Record<string, any> }} [opts.bootstrap] - provided settings in the server's answer format
 */
export function createBehaviorSettings(opts) {
  const { appKey, url: urlOpt, sdkName, sdkVersion, deviceId, deviceIdTypeNumeric, storage, transport, bus, bootstrap, disabled, salt, saltFormat, appVersion, offlineMode, blocked, logger, developer, queueLength, requestTimeoutMs, ua, requestCompression, disableContentTriggers } = opts;
  const getUrl = typeof urlOpt === 'function' ? urlOpt : () => urlOpt;
  const storageAppKey = typeof appKey === 'function' ? appKey() : appKey;
  const currentAppKey = typeof appKey === 'function' ? appKey : () => appKey;

  const validated = (source, values) => {
    const out = {};
    if (!values || typeof values !== 'object') return out;
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined || !SETTINGS[k]) continue;
      if (!SETTINGS[k][1](v)) {
        logger?.warn?.(`SDKBehaviorSettings, ignoring an invalid ${source} value for key:[${k}]:[${JSON.stringify(v)}]`);
        logger?.code?.('w121');
        continue;
      }
      const value = withoutEmptyLists(k, v);
      if (value !== undefined) out[k] = value;
    }
    return out;
  };

  const developerValues = validated('config', developer);
  let provided = bootstrap;
  if (typeof provided === 'string') {
    try { provided = JSON.parse(provided); } catch { provided = undefined; }
  }
  if (bootstrap !== undefined && bootstrap !== null && !isAnswer(provided, false)) {
    logger?.warn?.('setSDKBehaviorSettings, the provided behavior settings are not a valid answer ({"c": {...}}); they are ignored');
    logger?.code?.('w121');
  }

  /**
   * The answer in a stored value.
   * @param {string|null|undefined} raw
   * @returns {Record<string, any>|null} null when nothing is stored, or something that is not an answer
   */
  const storedAnswer = (raw) => {
    if (!raw) return null;
    try {
      const { rawResponse } = JSON.parse(raw) ?? {};
      return isAnswer(rawResponse, false) ? rawResponse : null;
    } catch { return null; }
  };

  // a storage that reads at once gives the stored answer here, so that it applies to what a page does right after init
  const readsAtOnce = typeof storage?.getSync === 'function';
  let atInit = null;
  if (readsAtOnce) {
    try { atInit = storedAnswer(storage.getSync(storageKey(storageAppKey))); } catch { /* the storage can not be read */ }
  }
  let answerValues = {};
  if (atInit) answerValues = validated('server', atInit.c);
  else if (isAnswer(provided, false)) {
    atInit = provided;
    answerValues = validated('provided', provided.c);
  }
  let effective = {};

  /**
   * The content triggers of an answer (guide § Content Zone, Content
   * Triggers): the event keys, view names and user properties whose
   * recording makes the SDK ask for content right away.
   * @param {any} value - the "jt" value next to "c"
   * @returns {{ e: string[], v: string[], p: string[] } | null} null when the
   *   answer has no content triggers or an invalid value, so that the
   *   journey trigger events and views apply
   */
  const readContentTriggers = (value) => {
    if (disableContentTriggers === true || value === undefined) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      logger?.warn?.(`SDKBehaviorSettings, Content triggers (jt) must be an object, ignoring them: [${JSON.stringify(value)}]`);
      logger?.code?.('w121');
      return null;
    }
    const triggers = { e: [], v: [], p: [] };
    for (const list of ['e', 'v', 'p']) {
      if (value[list] === undefined) continue;
      if (!Array.isArray(value[list])) {
        logger?.warn?.(`SDKBehaviorSettings, Content triggers (jt) list [${list}] must be an array, ignoring it`);
        logger?.code?.('w121');
        continue;
      }
      triggers[list] = value[list].filter((item) => typeof item === 'string' && item !== '');
    }
    return triggers;
  };
  let contentTriggers = atInit ? readContentTriggers(atInit.jt) : null;
  let settingsAtInit = Boolean(atInit);
  let settled = false;

  /**
   * End the wait for the first behavior settings answer of the run.
   * @param {boolean} answered - true when the answer arrived and is in use
   */
  const settle = (answered) => {
    if (settled) return;
    settled = true;
    bus.emit(BusEvent.SBS_SETTLED, { answered, settingsAtInit });
  };

  const compute = () => {
    const next = {};
    for (const [k, [def]] of Object.entries(SETTINGS)) {
      next[k] = k in answerValues ? answerValues[k] : (k in developerValues ? developerValues[k] : def);
    }
    return next;
  };
  effective = compute();

  /**
   * Make an answer the one in use and notify the features of every setting
   * whose value changed. The app can also turn on automatic sessions (ast)
   * and error capture (acr) after the start, so for these it is a change too
   * when the server begins or stops to decide.
   * @param {Record<string, any>} c - the answer's c
   */
  const adopt = (c) => {
    const decidedBefore = answerValues;
    answerValues = validated('server', c);
    const before = effective;
    effective = compute();
    const changed = {};
    const previous = {};
    for (const k of Object.keys(SETTINGS)) {
      const decider = (k === 'ast' || k === 'acr') && (k in decidedBefore) !== (k in answerValues);
      if (decider || JSON.stringify(before[k]) !== JSON.stringify(effective[k])) {
        changed[k] = effective[k];
        previous[k] = before[k];
      }
    }
    if (Object.keys(changed).length) bus.emit(BusEvent.SBS_CHANGED, { changed, before: previous });
    return { changed, before: previous };
  };

  const isTemporary = () => deviceId() === TEMPORARY_ID_VALUE;
  let lastFetchAt = 0;

  const fetchNow = async () => {
    if (disabled) return { skipped: true };
    if (typeof blocked === 'function' && blocked()) return { skipped: true, blocked: true };
    if (typeof offlineMode === 'function' && offlineMode()) return { skipped: true, deferred: true };
    if (isTemporary()) return { skipped: true };
    lastFetchAt = Date.now();
    const now = new Date();
    const params = {
      method: 'sc', app_key: currentAppKey(), device_id: deviceId(),
      sdk_name: sdkName, sdk_version: sdkVersion, timestamp: Date.now(),
      hour: now.getHours(), dow: now.getDay(), tz: -now.getTimezoneOffset(),
    };
    if (appVersion !== undefined) {
      const av = typeof appVersion === 'function' ? appVersion() : appVersion;
      if (av !== undefined) params.av = av;
    }
    if (typeof deviceIdTypeNumeric === 'function') {
      const t = deviceIdTypeNumeric();
      if (t !== undefined) params.t = t;
    }
    if (typeof ua === 'string' && ua) params.metrics = { _ua: ua };
    if (typeof queueLength === 'function') params.rr = queueLength();
    if (requestCompression === true) params.gzip = 1;
    if (disableContentTriggers !== true) params.jt = 1;
    const { payload: salted, wire } = await applySalt(params, { salt, saltFormat });
    const sentAt = Date.now();
    const sentUrl = getUrl();
    const answerIsStale = () => params.app_key !== currentAppKey() || sentUrl !== getUrl();
    let result;
    try {
      result = await transport.send({ url: `${sentUrl}/o/sdk`, method: chooseMethod(), payload: salted, functionName: 'server_config', timeoutMs: requestTimeoutMs, ...(wire !== undefined ? { wire } : {}) });
    } catch (e) {
      logger?.debug?.(`getAndSetServerConfig, request failed, using stored/default config:[${e}]`);
      bus.emit(BusEvent.SBS_FETCH_FAILED, { error: e });
      settle(false);
      return { error: e };
    }
    if (answerIsStale()) {
      logger?.debug?.('getAndSetServerConfig, ignoring the answer for a previous app key or server url');
      return { skipped: true, stale: true };
    }
    if (!(result.status >= 200 && result.status < 300)) {
      logger?.debug?.(`getAndSetServerConfig, request failed status:[${result.status}], using stored/default config`);
      bus.emit(BusEvent.SBS_FETCH_FAILED, { error: result });
      settle(false);
      return { error: result };
    }
    let parsed;
    try { parsed = JSON.parse(result.body); }
    catch (e) {
      logger?.debug?.(`getAndSetServerConfig, had an issue while parsing the response:[${e}]`);
      bus.emit(BusEvent.SBS_FETCH_FAILED, { error: e });
      settle(false);
      return { error: e };
    }
    if (!isAnswer(parsed, true)) {
      logger?.warn?.('getAndSetServerConfig, the answer is not {v, t, c}; keeping the settings in use');
      bus.emit(BusEvent.SBS_FETCH_FAILED, { error: new Error('invalid behavior settings answer') });
      settle(false);
      return { error: 'invalid answer' };
    }
    logger?.debug?.(`getAndSetServerConfig, config fetched successfully:[${JSON.stringify(parsed)}]`);
    // the content triggers are the same for every user of the app, so they are stored with the answer
    const stored = { v: parsed.v, t: parsed.t, c: parsed.c, ...(parsed.jt !== undefined && disableContentTriggers !== true ? { jt: parsed.jt } : {}) };
    // the settings of another app than the init app stay in memory, so that the next init never loads them
    if (params.app_key === storageAppKey) {
      Promise.resolve(
        storage.set(storageKey(storageAppKey), JSON.stringify({ fetchedAt: Date.now(), rawResponse: stored })),
      ).catch((err) => {
        logger?.error?.(`getAndSetServerConfig, failed to persist server config:[${err}]`);
        logger?.code?.('e501');
        bus.emit(BusEvent.SBS_FETCH_FAILED, { error: err });
      });
    }
    contentTriggers = readContentTriggers(parsed.jt);
    const adopted = adopt(parsed.c);
    bus.emit(BusEvent.SBS_ANSWER, { answer: parsed, url: sentUrl, deviceId: params.device_id, deviceIdType: params.t, ms: Date.now() - sentAt });
    settle(true);
    return adopted;
  };

  const HOUR_MS = 60 * 60 * 1000;
  let refreshGen = 0;
  let refreshTimer = null;

  const scheduleNextRefresh = (gen) => {
    refreshTimer = sdkSetTimeout(async () => {
      if (gen !== refreshGen) return;
      try { await fetchNow(); }
      catch { /* fetchNow already routes errors to the bus */ }
      if (gen === refreshGen) scheduleNextRefresh(gen);
    }, effective.scui * HOUR_MS);
  };

  return {
    /**
     * The value in effect for a setting key.
     * @param {string} key
     * @returns {any}
     */
    get(key) { return effective[key]; },
    /**
     * True when the server answer in use (or the provided settings while
     * nothing is stored) contains a valid value for the key, so it overrides
     * the developer's choice. An empty list does not count.
     * @param {string} key
     * @returns {boolean}
     */
    has(key) { return Object.prototype.hasOwnProperty.call(answerValues, key); },
    snapshot() { return { ...effective }; },
    fetchNow,

    /**
     * The content triggers in use ("jt"), from the last answer, the stored
     * answer or the provided settings.
     * @returns {{ e: string[], v: string[], p: string[] } | null} null while
     *   there are none, so that the journey trigger events and views apply
     */
    contentTriggers() { return contentTriggers; },

    /**
     * Whether the wait for the first behavior settings answer of the run is over.
     * @returns {boolean}
     */
    isSettled() { return settled; },

    settle,

    /**
     * Use the answer that another tab of the site stored. Something that is
     * not an answer is ignored, and so is an answer for the app that this page
     * started with while it reports to another one.
     * @param {any} answer
     */
    follow(answer) {
      if (currentAppKey() !== storageAppKey || !isAnswer(answer, true)) return;
      logger?.debug?.('populateServerConfig, another tab stored new behavior settings; using them');
      contentTriggers = readContentTriggers(answer.jt);
      adopt(answer.c);
    },

    /**
     * True when scui hours have passed since the last fetch, so a page that
     * becomes visible again fetches the settings.
     * @returns {boolean}
     */
    isStale() { return Date.now() - lastFetchAt >= effective.scui * HOUR_MS; },

    /**
     * Begin periodic refresh of SBS at the `scui` interval.
     * Idempotent — re-arming bumps the generation so any
     * in-flight tick from a previous start is harmlessly discarded.
     */
    startAutoRefresh() {
      if (disabled) return;
      refreshGen += 1;
      if (refreshTimer) sdkClearTimeout(refreshTimer);
      scheduleNextRefresh(refreshGen);
    },

    /**
     * Cancel the periodic refresh. Safe to call when not running. Bumping the
     * generation guarantees that an in-flight tick (already past its
     * `setTimeout` boundary, awaiting `fetchNow`) cannot re-arm.
     */
    stopAutoRefresh() {
      refreshGen += 1;
      if (refreshTimer) { sdkClearTimeout(refreshTimer); refreshTimer = null; }
    },

    /**
     * Read the stored answer, which replaces the provided settings, from a
     * storage that does not read at once. A stored value that is not an
     * answer is ignored.
     */
    async rehydrate() {
      if (readsAtOnce) return;
      let cached;
      try { cached = await storage.get(storageKey(storageAppKey)); }
      catch { return; }
      const answer = storedAnswer(cached);
      if (!answer) return;
      settingsAtInit = true;
      contentTriggers = readContentTriggers(answer.jt);
      adopt(answer.c);
    },
  };
}
