import { BusEvent, TEMPORARY_ID_VALUE } from './constants.js';
import { WIRE_KEY, restampEvents, timeNow } from './request-builder.js';
import { sdkSetTimeout, sdkClearTimeout } from './zone-free.js';

const storageKey = (appKey) => `countly:${appKey}:queue`;
const PERSIST_DEBOUNCE_MS = 100;
/** A tab that changes the device ID or the profile waits this long for what the other tabs leave. */
const TAB_COLLECT_MS = 500;
/** After another tab changes the device ID, a tab sends nothing of its own for this long. */
const TAB_PAUSE_MS = 2000;
const HOUR_MS = 3600 * 1000;

/**
 * How many of the oldest requests a full queue removes before a new request
 * is added (guide § Queue Size Limit): at most 100 of the overflow plus one
 * for the new request, or the whole overflow plus one without the gradual
 * cleaner.
 * @param {number} length
 * @param {number} cap
 * @param {boolean} gradual
 * @returns {number}
 */
const removalsForNewRequest = (length, cap, gradual) => {
  if (length < cap) return 0;
  const overflow = length - cap;
  return (gradual ? Math.min(overflow, 100) : overflow) + 1;
};

/**
 * Synchronous constructor. Initial queue is empty; call `.rehydrate()` to load
 * any persisted envelopes from storage. Normal flow: the client calls rehydrate
 * once during bootstrap before the heartbeat starts.
 *
 * @param {Object} args
 * @param {{ appKey: string, maxQueueSize: number, maxRequestAgeHours?: number, url?: string, failTimeoutMs?: number }} args.cfg
 * @param {import('./types.js').Storage} args.storage
 * @param {import('./types.js').Transport} args.transport
 * @param {ReturnType<typeof import('./bus.js').createBus>} args.bus
 * @param {ReturnType<typeof import('./logger.js').createLogger>} args.logger
 * @param {ReturnType<typeof import('./backoff.js').createBackoff>} args.backoff
 * @param {(env: any) => Promise<Record<string, any>>} args.stamp
 * @param {(status: number, body: string) => boolean} args.validator
 * @param {() => boolean} [args.isDeviceTemporary] - returns true while the
 *   device id is the temporary-id placeholder; drainOnce short-circuits so
 *   queued requests accumulate but are never sent until the mode exits.
 * @param {() => number} [args.deviceIdTypeNumeric] - returns the current
 *   device-id type as the numeric wire value; frozen onto
 *   each envelope at enqueue time so later type changes do not alter already-
 *   queued requests (mirrors legacy #prepareRequest/#toRequestQueue contract).
 * @param {() => boolean} [args.isBlocked] - visitor-level tracking gate
 *   (bot / opt-out): while true, pushes are dropped and queued envelopes are
 *   held (never drained) until the gate lifts.
 * @param {(envelope: any) => void} [args.beforePush] - hook invoked with each
 *   accepted envelope right before it is enqueued (user-data flush chokepoint).
 * @param {() => number} [args.dropAgeHours] - requests older than this many
 *   hours are dropped; 0 turns dropping off.
 * @param {import('./types.js').Storage} [args.tabStorage] - storage of this
 *   browser tab (sessionStorage). With it, the tab keeps its requests there
 *   while it can send them, and `storage` is the list the tabs hand requests
 *   over in: requests move there while they can't be sent for now (offline
 *   mode, temporary ID, networking off, failure cool-down, backoff) and when
 *   the page is left, and a tab that can send adopts them. Requests with the
 *   offline placeholder ID are adopted only by a tab that leaves offline
 *   mode, with its new ID.
 * @param {() => boolean} [args.networkingOff] - true while the server turned networking off
 * @param {() => boolean} [args.isHidden] - true while the page is in the background
 * @param {() => void} [args.flushEvents] - packs the pending events into a
 *   request, before the tab leaves its requests to the other tabs
 * @param {() => string} [args.currentDeviceId] - the device ID in use
 */
export function createRequestQueue(args) {
  const { cfg, storage, transport, bus, logger, backoff, stamp, validator, isDeviceTemporary, deviceIdTypeNumeric } = args;
  const queueCap = typeof args.queueCap === 'function' ? args.queueCap : () => cfg.maxQueueSize;
  const trackingOff = typeof args.trackingOff === 'function' ? args.trackingOff : () => false;
  const isBlocked = typeof args.isBlocked === 'function' ? args.isBlocked : () => false;
  const beforePush = typeof args.beforePush === 'function' ? args.beforePush : null;
  const dropAgeHours = typeof args.dropAgeHours === 'function' ? args.dropAgeHours : () => 0;
  const networkingOff = typeof args.networkingOff === 'function' ? args.networkingOff : () => false;
  const tabStorage = args.tabStorage && typeof args.tabStorage.set === 'function' ? args.tabStorage : null;
  const gradualCleaner = cfg.disableGradualRequestCleaner !== true;
  const queueStorageKey = storageKey(cfg.appKey);
  const persistDelay = typeof cfg.persistDebounceMs === 'number' && cfg.persistDebounceMs >= 0 ? cfg.persistDebounceMs : PERSIST_DEBOUNCE_MS;
  const hidden = typeof args.isHidden === 'function' ? args.isHidden : () => false;
  const flushEvents = typeof args.flushEvents === 'function' ? args.flushEvents : () => {};
  const currentDeviceId = typeof args.currentDeviceId === 'function' ? args.currentDeviceId : () => null;
  const signalKey = `countly:${cfg.appKey}:handover`;

  /**
   * True for a request whose timestamp is older than the drop age. A request
   * without a timestamp is kept.
   * @param {any} env
   * @returns {boolean}
   */
  const isTooOld = (env) => {
    const hours = dropAgeHours();
    if (!(hours > 0) || !env || typeof env.enqueuedAt !== 'number') return false;
    return env.enqueuedAt < Date.now() - hours * HOUR_MS;
  };

  let envelopes = [];
  const runtime = new Map();
  let halted = false;
  let persistTimer = null;
  let inFlight = null;
  let inFlightEnvelope = null;
  let currentDrain = null;
  let failTimeout = 0;
  let holdUntil = 0;
  // until the visitor opens a page that the browser only prepares, the requests stay in memory: the page may never be
  // opened, and it does not have the storage of its tab yet
  let notOpened = !!cfg.startWhen;
  let waitingToRetry = false;
  let collectUntil = 0;
  let collectTimer = null;
  let pausedUntil = 0;
  let pauseTimer = null;
  let sendingUpTo = null;
  let started = false;
  let loadedAtStart = false;
  /** @type {Promise<void>|null} */
  let drainPromise = null;
  /** @type {() => Promise<void>} */
  let drain = () => Promise.resolve();
  /** @type {Array<{ id: any, resolve: () => void }>} direct requests that wait for the queue */
  const waiters = [];
  /** @type {any} */
  let api = null;

  /**
   * Whether this tab can send its requests now; while it can't, a tab with
   * its own storage keeps them in the shared list instead.
   * @returns {boolean}
   */
  const canSendNow = () => cfg.offlineMode !== true
    && !(typeof isDeviceTemporary === 'function' && isDeviceTemporary())
    && !networkingOff()
    && !backoff.isPaused()
    && Date.now() >= failTimeout;

  // a browser storage the legacy build reads at once: hand-over, take-over and saving then happen synchronously, as in countly-sdk-js
  const syncCapable = typeof storage.getSync === 'function' && typeof storage.setSync === 'function' && typeof storage.removeSync === 'function'
    && (!tabStorage || (typeof tabStorage.getSync === 'function' && typeof tabStorage.setSync === 'function' && typeof tabStorage.removeSync === 'function'));

  const parseList = (raw) => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  };

  const readList = async (from) => {
    if (syncCapable) return readListNow(from);
    try { return parseList(await from.get(queueStorageKey)); } catch { return []; }
  };

  const readListNow = (from) => {
    try {
      return typeof from.getListSync === 'function' ? from.getListSync(queueStorageKey) || [] : parseList(from.getSync(queueStorageKey));
    } catch { return []; }
  };

  const writeListNow = (to, list) => {
    if (typeof to.setListSync === 'function') to.setListSync(queueStorageKey, list);
    else to.setSync(queueStorageKey, JSON.stringify(list));
  };

  /**
   * Whether a request is stored. In a page of the npm client a request with a file, a profile picture, stays in memory:
   * as text the file would take the room of all other requests (guide § User Profiles). The web SDK stores it.
   * @param {any} env
   * @returns {boolean}
   */
  const isStored = (env) => !(env.upload && syncCapable && cfg.webSdkRules !== true);

  /**
   * Store this tab's own requests in its storage.
   * @returns {Promise<void>|void}
   */
  const writeOwn = () => (syncCapable
    ? writeListNow(tabStorage, envelopes.filter(isStored))
    : tabStorage.set(queueStorageKey, JSON.stringify(envelopes)));

  const isTempEnvelope = (env) => !!(env && env.payload && env.payload.device_id === TEMPORARY_ID_VALUE);

  /**
   * Whether a request changes how the server treats the requests after it: a
   * profile update, a device ID merge or a consent change. The queue is sent
   * right away up to such a request.
   * @param {any} env
   * @returns {boolean}
   */
  const isOrderSensitive = (env) => !!(env && env.payload
    && (env.payload.user_details || env.payload.old_device_id || env.payload.consent));

  /**
   * Whether this tab holds back its own sending around a device ID or profile
   * change: while it collects what the other tabs leave, or while another tab
   * changes the device ID.
   * @returns {boolean}
   */
  const holding = () => {
    const now = Date.now();
    return now < collectUntil || now < pausedUntil;
  };

  /**
   * Move this tab's unsent requests to the shared list, where they outlast the
   * tab, for the tab in front or the next page to send; the list keeps at most
   * the queue size, the newest first kept. The request on its way stays, as it
   * has almost always reached the server already. Until this tab takes the
   * requests back it sends nothing of its own, which would overtake them.
   * @param {{ includeInFlight?: boolean, forChangingTab?: boolean }} [opts] -
   *   `forChangingTab`: they are left for a tab that changes the device ID or
   *   the profile and sends them, so this tab does not wait to take them back
   * @returns {Promise<void>}
   */
  const handOver = (opts = {}) => {
    if (notOpened) return Promise.resolve();
    const leave = (shared) => {
      const moving = envelopes.filter((env) => isStored(env) && (opts.includeInFlight || env.id !== inFlight));
      // the request on its way leaves this tab's list too: it has almost always reached the server already
      const dropOnItsWay = () => {
        if (!opts.includeInFlight && inFlight !== null) envelopes = envelopes.filter((env) => env.id !== inFlight);
      };
      if (!moving.length) {
        dropOnItsWay();
        return writeOwn();
      }
      const sharedIds = new Set(shared.map((env) => env && env.id));
      let list = shared.concat(moving.filter((env) => !sharedIds.has(env.id)));
      const cap = queueCap();
      if (list.length > cap) list = list.slice(-cap);
      const moved = () => {
        const movedIds = new Set(moving.map((env) => env.id));
        envelopes = envelopes.filter((env) => !movedIds.has(env.id));
        for (const id of movedIds) runtime.delete(id);
        dropOnItsWay();
        if (!opts.forChangingTab) waitingToRetry = true;
        return writeOwn();
      };
      const kept = (e) => {
        logger.warn(`leaveUnsentRequests, could not leave the unsent requests for other tabs:[${e}]`);
        dropOnItsWay();
        return writeOwn();
      };
      if (syncCapable) {
        try { writeListNow(storage, list); } catch (e) { return kept(e); }
        return moved();
      }
      return Promise.resolve(storage.set(queueStorageKey, JSON.stringify(list))).then(moved, kept);
    };
    if (syncCapable) {
      const nothingToMove = envelopes.every((env) => !isStored(env) || (!opts.includeInFlight && env.id === inFlight));
      try { return Promise.resolve(leave(nothingToMove ? [] : readListNow(storage))); } catch (e) { return Promise.reject(e); }
    }
    return readList(storage).then(leave);
  };

  /**
   * Hand over what this tab has not sent, its pending events packed into a
   * request first.
   * @param {{ includeInFlight?: boolean, forChangingTab?: boolean }} [opts]
   * @returns {Promise<void>}
   */
  const handOverAll = (opts) => {
    if (!tabStorage || halted) return Promise.resolve();
    try { flushEvents(); } catch (e) { logger.debug?.(`handOver, the pending events could not be packed:[${e}]`); }
    return handOver(opts);
  };

  /**
   * Take over the requests the other tabs left in the shared list, ahead of
   * this tab's own. Requests left under the offline placeholder ID get the ID
   * that ends offline mode, or this tab's ID when it has a real one.
   * @param {boolean} sendNow - false when the caller or the heartbeat sends
   * @param {{ newId?: string, newTypeNumeric?: number }} [exit] - this tab just left offline mode
   * @returns {Promise<void>}
   */
  const takeHandedOver = (sendNow, exit) => {
    if (!tabStorage || halted) return Promise.resolve();
    waitingToRetry = false;
    if (syncCapable) {
      const stored = readListNow(storage).filter((env) => env && typeof env === 'object');
      if (!stored.length) {
        releaseWaiters();
        return Promise.resolve();
      }
      try { storage.removeSync(queueStorageKey); } catch { return Promise.resolve(); }
      adopt(stored, sendNow, exit);
      return Promise.resolve();
    }
    return readList(storage).then((list) => {
      const stored = list.filter((env) => env && typeof env === 'object');
      if (!stored.length) return undefined;
      return Promise.resolve(storage.remove(queueStorageKey)).then(() => adopt(stored, sendNow, exit));
    });
  };

  /**
   * Change the requests of the shared list, where those of this tab and of
   * the other tabs wait that could not be sent.
   * @param {(list: Array<any>) => Array<any>} change - gives the requests to keep
   */
  const changeShared = (change) => {
    if (!tabStorage || halted) return;
    const failed = (e) => logger.warn(`changeQueuedRequests, the requests left for other tabs could not be changed:[${e}]`);
    if (syncCapable) {
      const list = readListNow(storage);
      try { if (list.length) writeListNow(storage, change(list)); } catch (e) { failed(e); }
      return;
    }
    readList(storage)
      .then((list) => (list.length ? storage.set(queueStorageKey, JSON.stringify(change(list))) : undefined))
      .catch(failed);
  };

  /**
   * Put the taken requests ahead of this tab's own.
   * @param {Array<any>} shared - the requests taken from the shared list
   * @param {boolean} sendNow
   * @param {{ newId?: string, newTypeNumeric?: number }} [exit]
   */
  const adopt = (shared, sendNow, exit) => {
    const temporary = typeof isDeviceTemporary === 'function' && isDeviceTemporary();
    const id = exit && exit.newId ? exit.newId : (temporary ? null : currentDeviceId());
    const t = exit && exit.newId ? exit.newTypeNumeric : (typeof deviceIdTypeNumeric === 'function' ? deviceIdTypeNumeric() : undefined);
    if (typeof id === 'string' && id && id !== TEMPORARY_ID_VALUE) {
      for (const env of shared) {
        if (!isTempEnvelope(env)) continue;
        env.payload.device_id = id;
        if (t !== undefined) env.payload.t = t;
      }
    }
    const ownIds = new Set(envelopes.map((env) => env.id));
    envelopes = shared.filter((env) => !ownIds.has(env.id)).concat(envelopes);
    const cap = queueCap();
    if (envelopes.length > cap) envelopes = envelopes.filter((env, i) => env.id === inFlight || i >= envelopes.length - cap);
    schedulePersist();
    noteOrderSensitive(shared, sendNow);
    releaseWaiters();
  };

  /**
   * Note the newest order-sensitive request among the given ones and send the
   * queue up to it.
   * @param {Array<any>} list - requests that just entered the queue
   * @param {boolean} sendNow - false to leave the sending to the heartbeat
   */
  const noteOrderSensitive = (list, sendNow) => {
    for (let i = list.length - 1; i >= 0; i--) {
      if (isOrderSensitive(list[i])) {
        sendUpTo(list[i], sendNow);
        return;
      }
    }
  };

  /**
   * Send the queue right away, without waiting for the heartbeat, until the
   * given request is out; the one further back in the queue counts.
   * @param {any} env
   * @param {boolean} sendNow
   */
  const sendUpTo = (env, sendNow) => {
    if (envelopes.indexOf(env) > envelopes.indexOf(sendingUpTo)) sendingUpTo = env;
    if (sendNow) sendNextRightAway();
  };

  /**
   * Send the next request while the queue still holds the request noted to
   * send up to.
   */
  const sendNextRightAway = () => {
    if (!started || halted || cfg.testMode || isBlocked() || !api) return;
    if (envelopes.indexOf(sendingUpTo) === -1) {
      sendingUpTo = null;
      return;
    }
    if (!canSendNow()) return;
    Promise.resolve(api.drainOnce()).catch(() => { /* logged via bus */ });
  };

  /** The queue is stored at each change, during the call that changes it. */
  const storedAtOnce = persistDelay === 0 && syncCapable;

  /**
   * Store the queue: in the tab's storage while it can send, otherwise in the shared list. That list can be long, so
   * with a queue that is stored at each change the heartbeat moves the requests there, not the call that made them.
   * @returns {Promise<void>}
   */
  const writeQueue = () => {
    if (notOpened) return Promise.resolve();
    try {
      if (tabStorage) return storedAtOnce || (canSendNow() && !waitingToRetry) ? Promise.resolve(writeOwn()) : handOver();
      return Promise.resolve(syncCapable
        ? writeListNow(storage, envelopes.filter(isStored))
        : storage.set(queueStorageKey, JSON.stringify(envelopes)));
    } catch (e) {
      return Promise.reject(e);
    }
  };

  const schedulePersist = () => {
    if (halted) return;
    if (storedAtOnce) {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      writeQueue().catch((e) => {
        logger.error('queue persist failed', e);
        logger.code?.('e501');
      });
      return;
    }
    if (persistTimer) return;
    persistTimer = sdkSetTimeout(() => {
      persistTimer = null;
      writeQueue().catch((e) => {
        logger.error('deferred queue persist failed', e);
        logger.code?.('e501');
      });
    }, persistDelay);
  };

  const flushPersist = async () => {
    if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
    await writeQueue();
  };

  /**
   * With a storage read at once, load the stored requests while the client is
   * created, as countly-sdk-js does at init: this tab's own, then, in front,
   * what the other tabs left. A corrupt stored list is dropped.
   */
  const loadAtStart = () => {
    if (!syncCapable) return;
    const from = tabStorage || storage;
    let stored = null;
    if (typeof from.getListSync === 'function') stored = readListNow(from);
    else {
      let raw = null;
      try { raw = from.getSync(queueStorageKey); } catch { raw = null; }
      try { stored = raw ? JSON.parse(raw) : null; } catch {
        logger.error('queue rehydrate parse failed; clearing corrupt entry');
        logger.code?.('e503');
        try { from.removeSync(queueStorageKey); } catch { /* nothing to remove */ }
      }
    }
    if (Array.isArray(stored)) envelopes = stored.filter((env) => env && typeof env === 'object').concat(envelopes);
    loadedAtStart = true;
    if (tabStorage && !hidden()) takeHandedOver(false).catch(() => { /* kept in the shared list */ });
  };

  /**
   * Let the direct requests go that no longer have to wait: after a request
   * was sent, when the pause after another tab's change ends, when the queue
   * changes, and at halt.
   */
  const releaseWaiters = () => {
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (halted || !api.mustWait(waiters[i].id)) waiters.splice(i, 1)[0].resolve();
    }
  };

  const isMerge = (env) => !!(env && env.payload && env.payload.old_device_id);

  /**
   * Whether one of the requests that wait to be sent, in this tab or left by
   * it in the shared list, passes a test.
   * @param {(env: any) => boolean} test
   * @returns {boolean} true when one passes
   */
  const someWaits = (test) => envelopes.some(test) || !!(tabStorage && waitingToRetry && syncCapable && readListNow(storage).some(test));

  const ageEvictHead = () => {
    let evicted = 0;
    while (envelopes.length && isTooOld(envelopes[0])) {
      const dropped = envelopes.shift();
      runtime.delete(dropped.id);
      evicted++;
      logger.warn('processRequestQueue, a request older than the drop age is dropped instead of being sent', { id: dropped.id });
      logger.code?.('w330');
    }
    if (evicted) schedulePersist();
    return evicted;
  };

  const sendHead = (functionName, onSuccess) => {
    const envelope = envelopes[0];
    inFlight = envelope.id;
    inFlightEnvelope = envelope;
    currentDrain = (async () => {
      try {
        const stamped = await stamp(envelope, Math.max(0, envelopes.length - 1));
        const start   = Date.now();
        const envUrl = envelope.url;
        const isAbsolute = typeof envUrl === 'string' && /^https?:\/\//i.test(envUrl);
        const fullUrl = (!isAbsolute && cfg.url) ? `${cfg.url}${envUrl}` : envUrl;
        let result;
        try {
          const wire = stamped[WIRE_KEY];
          const upload = envelope.upload;
          result = await transport.send({ url: fullUrl, method: envelope.method, payload: stamped, functionName, queued: true, timeoutMs: cfg.requestTimeoutMs, ...(wire !== undefined ? { wire } : {}), ...(upload !== undefined ? { upload } : {}) });
        } catch (err) {
          result = { ok: false, status: 0, body: '', durationMs: Date.now() - start, error: err };
        }
        if (result.pageLeft) {
          // like a request on its way when the queue is handed over, it has almost always reached the server already
          envelopes = envelopes.filter((env) => env !== envelope);
          runtime.delete(envelope.id);
          schedulePersist();
          return false;
        }
        backoff.recordResponseTime(result.durationMs ?? (Date.now() - start));

        const statusOk = result.status >= 200 && result.status < 300;
        let isValid = false;
        if (statusOk) {
          try { isValid = validator(result.status, result.body); }
          catch (e) {
            logger.warn('response validator threw; treating as failure', e);
            isValid = false;
          }
        }
        if (isValid) {
          const index = envelopes.indexOf(envelope);
          if (index !== -1) envelopes.splice(index, 1);
          runtime.delete(envelope.id);
          failTimeout = 0;
          backoff.check({ enqueuedAt: envelope.enqueuedAt, queueLength: envelopes.length });
          if (typeof onSuccess === 'function') {
            try { onSuccess(stamped); }
            catch { logger.debug?.('sendHead onSuccess handler threw'); }
          }
          schedulePersist();
          logger.debug(`sendRequest, request completed status:[${result.status}], duration:[${((result.durationMs ?? 0) / 1000)}s]`);
          bus.emit(BusEvent.REQUEST_SENT, { envelope, result });
          releaseWaiters();
          return true;
        }
        if (statusOk) {
          logger.debug(`sendRequest, invalid response from server status:[${result.status}]; retaining for retry`);
        } else if (result.status === 0 && result.error && result.error.name === 'AbortError') {
          logger.debug(`sendRequest, request timed out after:[${cfg.requestTimeoutMs}]ms; retaining for retry`);
        } else if (result.status === 0) {
          logger.debug(`sendRequest, request failed (network error):[${result.error ?? 'unknown'}]; retaining for retry`);
        } else {
          logger.debug(`sendRequest, request failed status:[${result.status}]; retaining for retry`);
        }
        const r = runtime.get(envelope.id) ?? { attempts: 0, lastError: null };
        r.attempts++;
        r.lastError = result.error ?? result;
        runtime.set(envelope.id, r);
        const cooldown = typeof cfg.failTimeoutMs === 'number' ? cfg.failTimeoutMs : 60_000;
        if (cooldown > 0) failTimeout = Date.now() + cooldown;
        bus.emit(BusEvent.REQUEST_FAILED, { envelope, error: result.error ?? result, result, attempts: r.attempts, retryable: true });
        // a tab in the background can be closed without any further event; the shared list keeps what it could not send
        if (tabStorage && hidden()) {
          inFlight = null;
          inFlightEnvelope = null;
          handOverAll().catch(() => { /* kept in the tab */ });
        }
        return false;
      } finally {
        inFlight = null;
        inFlightEnvelope = null;
        currentDrain = null;
      }
    })();
    return currentDrain;
  };

  api = {
    /**
     * The client is ready, with the stored requests loaded: from now on the
     * queue is sent right away up to an order-sensitive request, starting
     * with one queued before.
     */
    start() {
      started = true;
      if (sendingUpTo) sendNextRightAway();
    },
    length() { return envelopes.length; },
    peek()   { return envelopes[0]; },
    /**
     * Shallow copy of the current in-memory envelopes. Exposed for legacy
     * queue-inspection (`Countly._internals.getLocalQueues()`) so the cypress
     * harness reads live state without waiting on the persist debounce.
     */
    snapshot() { return envelopes.slice(); },
    /**
     * Whether the queue is currently in the post-failure cooldown window.
     * Exposed so `client.flush()` can short-circuit instead of spinning on
     * the `while (length > 0)` loop while drainOnce no-ops.
     */
    isFailCooldown() { return Date.now() < failTimeout; },

    /**
     * End the wait after a failed request. changeServerUrl calls it, because
     * the wait was for the previous server.
     */
    resetFailCooldown() { failTimeout = 0; },

    /**
     * The payload of the request being sent right now, or null.
     * @returns {Record<string, any>|null}
     */
    inFlightPayload() {
      return inFlightEnvelope ? inFlightEnvelope.payload : null;
    },

    /**
     * Read persisted envelopes from storage; prepend them in front of any
     * in-memory envelopes pushed before rehydrate completes (preserves order:
     * older-on-disk first, then newer-in-memory).
     */
    async rehydrate() {
      if (loadedAtStart) return;
      if (tabStorage) {
        const own = await readList(tabStorage);
        const ownIds = new Set(envelopes.map((env) => env.id));
        envelopes = own.filter((env) => env && !ownIds.has(env.id)).concat(envelopes);
        if (!hidden()) await takeHandedOver(false);
        return;
      }
      let persisted;
      try { persisted = await storage.get(queueStorageKey); }
      catch (e) { logger.warn('queue rehydrate read failed', e); return; }
      if (!persisted) return;
      let arr;
      try { arr = JSON.parse(persisted); }
      catch (e) {
        logger.error('queue rehydrate parse failed; clearing corrupt entry', e);
        logger.code?.('e503');
        try { await storage.remove(queueStorageKey); }
        catch (e2) { logger.warn('failed to remove corrupt queue entry', e2); }
        envelopes = [];
        return;
      }
      if (!Array.isArray(arr) || arr.length === 0) return;
      envelopes = arr.concat(envelopes);
    },

    /** The visitor opened the page: give the requests recorded so far, and the events in them, the current time. */
    restamp() {
      notOpened = false;
      for (const env of api.snapshot()) {
        if (!env.payload || typeof env.payload !== 'object') continue;
        if (Array.isArray(env.payload.events)) restampEvents(env.payload.events);
        Object.assign(env.payload, timeNow());
        env.enqueuedAt = env.payload.timestamp;
      }
    },

    push(envelope) {
      if (isBlocked()) {
        logger.debug?.('push, dropped: tracking blocked for this visitor');
        return;
      }
      if (beforePush) beforePush(envelope);
      if (trackingOff()) {
        logger.debug?.('push, dropped: SBS tracking=false');
        return;
      }
      if (typeof deviceIdTypeNumeric === 'function'
          && envelope && envelope.payload && typeof envelope.payload === 'object'
          && envelope.payload.t === undefined) {
        const t = deviceIdTypeNumeric();
        if (t !== undefined) envelope.payload.t = t;
      }
      // the temporary consent mode keeps new requests in memory
      if (api.keep?.(envelope)) return;
      const cap = queueCap();
      if (envelopes.length >= cap) {
        const before = envelopes.length;
        envelopes = envelopes.filter((env) => env.id === inFlight || !isTooOld(env));
        if (envelopes.length < before) {
          logger.warn(`processRequestQueue, dropped [${before - envelopes.length}] requests older than the drop age`);
          for (let i = envelopes.length; i < before; i++) logger.code?.('w330');
        }
      }
      let toRemove = removalsForNewRequest(envelopes.length, cap, gradualCleaner);
      if (toRemove > 0) {
        logger.warn(`processRequestQueue, request queue is full; dropping the oldest [${toRemove}] requests`);
        for (let i = 0; i < toRemove; i++) logger.code?.('w310');
        envelopes = envelopes.filter((env) => {
          if (toRemove > 0 && env.id !== inFlight) {
            toRemove--;
            runtime.delete(env.id);
            return false;
          }
          return true;
        });
      }
      envelopes.push(envelope);
      schedulePersist();
      bus.emit(BusEvent.REQUEST_ENQUEUED, { envelope });
      // the other tabs leave their requests first; a merge was announced with its new device ID
      if (isOrderSensitive(envelope) && !envelope.payload.old_device_id) api.announceChange();
      noteOrderSensitive([envelope], true);
    },

    halt() {
      halted = true;
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      releaseWaiters();
    },
    resume() { halted = false; },

    /**
     * Hold the heartbeat drain for at most `maxMs` (legacy PR#49
     * pending-request buffer). Safe to call once at startup; released early
     * via releaseHold() (hints resolved/rejected) or by client.flush().
     * @param {number} maxMs
     */
    hold(maxMs) {
      if (typeof maxMs !== 'number' || !(maxMs > 0)) return;
      holdUntil = Date.now() + maxMs;
    },
    releaseHold() { holdUntil = 0; },

    /**
     * Merge `fields` into the metrics object of every QUEUED begin_session
     * envelope (legacy PR#49: begin_session metrics recomputed when UA Client
     * Hints resolve). Only envelopes that already carry a metrics object are
     * touched — presence/consent decisions stay with the plugin that built
     * the request.
     * @param {Record<string, any>} fields - wire-keyed metrics values
     * @param {any[]} [list] - the envelopes to change, by default those in the queue
     */
    patchQueuedMetrics(fields, list = envelopes) {
      if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) return;
      let touched = 0;
      for (const env of list) {
        const p = env && env.payload;
        // a session that began without the metrics consent carries only the user agent
        if (p && p.begin_session !== undefined && p.metrics && typeof p.metrics === 'object' && Object.keys(p.metrics).some((key) => key !== '_ua')) {
          Object.assign(p.metrics, fields);
          touched++;
        }
      }
      if (touched > 0) schedulePersist();
    },

    drainOnce() {
      // one drain at a time: a second caller waits for it instead of sending the same request again
      if (drainPromise) return drainPromise;
      drainPromise = drain().then((sent) => {
        drainPromise = null;
        // a request queued while this one was on its way goes out next, up to the order-sensitive one
        if (sent === true) sendNextRightAway();
      }, (e) => {
        drainPromise = null;
        throw e;
      });
      return drainPromise;
    },

    /**
     * Send the request at the head of the queue, when nothing holds it back.
     * A tab with its own storage first takes back what it left in the shared
     * list, once it is in front and may send, and while it cannot send it
     * leaves its requests there, where they outlast the tab.
     * @returns {Promise<boolean|void>} true when a request was sent
     */
    async drainBody() {
      if (halted) return;
      if (isBlocked()) return;
      if (tabStorage) {
        if (waitingToRetry && canSendNow() && !hidden()) await takeHandedOver(true);
        if ((!canSendNow() || waitingToRetry) && envelopes.some((env) => env.id !== inFlight)) await handOver();
      }
      if (cfg.offlineMode || cfg.testMode) return;
      if (typeof isDeviceTemporary === 'function' && isDeviceTemporary()) return;
      if (backoff.isPaused()) return;
      if (Date.now() < failTimeout) return;
      if (Date.now() < holdUntil) return;
      if (inFlight !== null) {
        if (currentDrain) await currentDrain;
        return;
      }
      if (holding()) return;
      if (tabStorage && waitingToRetry) return;
      if (halted || inFlight !== null) return;
      const evicted = ageEvictHead();
      if (evicted) return;
      if (!envelopes.length) return;
      return sendHead('send_request_queue');
    },

    /**
     * Journey-trigger drain (legacy #drainRequestQueueForJourney +
     * #sendNextRequestFromQueueForJourney): send queued
     * envelopes one-by-one under the 'journey_trigger_send_request' tag
     * until the queue is empty. BYPASSES the testMode hold (legacy's
     * test_mode gate lives in #heartBeat, not #sendRequestFromQueue — the
     * behavior_settings spec inits with test_mode and still expects the
     * journey send) but respects offline/temp-id, and waits out an
     * in-flight send / backoff pause / fail-cooldown for up to 5 × 500 ms
     * per request. `onRequestSent(stampedParams)` fires per
     * successful request so the caller can mark its pending event ids.
     *
     * @param {(params: Record<string, any>) => void} [onRequestSent]
     * @returns {Promise<boolean>} true when the queue fully drained.
     */
    async drainForJourney(onRequestSent) {
      if (halted) return false;
      if (isBlocked()) return false;
      if (cfg.offlineMode) return false;
      if (typeof isDeviceTemporary === 'function' && isDeviceTemporary()) return false;
      if (!envelopes.length) return true;
      const initialQueueLength = envelopes.length;
      for (let i = 0; i < initialQueueLength; i++) {
        if (drainPromise) await drainPromise;
        let waitAttempts = 0;
        while ((inFlight !== null || backoff.isPaused() || Date.now() < failTimeout) && waitAttempts < 5) {
          waitAttempts++;
          await new Promise((r) => sdkSetTimeout(r, 500));
        }
        if (inFlight !== null || backoff.isPaused() || Date.now() < failTimeout) return false;
        if (!envelopes.length) return true;
        const sent = await sendHead('journey_trigger_send_request', onRequestSent);
        if (!sent) return false;
        if (!envelopes.length) return true;
      }
      return envelopes.length === 0;
    },

    /**
     * Walk every queued envelope and selectively rewrite `payload.device_id`
     * (and `payload.t`) to the supplied values — but ONLY for envelopes whose
     * device_id is the temporary-id placeholder (`[CLY]_temp_id`). This is the
     * legacy contract: only `"[CLY]_temp_id"`
     * entries are re-stamped; pre-offline envelopes that already carry a real
     * device_id keep their original identity so server attribution is correct.
     *
     * `newTypeNumeric` rewrites `payload.t` on matched envelopes alongside
     * `device_id` — legacy exit-resync rewrites BOTH fields.
     *
     * Used by client.js when transitioning out of temporary-id mode.
     * When the queue is a mix of pre-offline real-id envelopes
     * and in-offline temp-placeholder envelopes (runtime `enableOfflineMode`
     * use-case), only the placeholder ones may be rewritten so the server can
     * correctly correlate them with the new identity.
     *
     * @param {string} newId
     * @param {number} [newTypeNumeric] - numeric wire value of the new device-id
     *   type; when supplied, also rewrites payload.t on matched
     *   envelopes so the type reflects the post-exit identity.
     */
    rewriteDeviceId(newId, newTypeNumeric) {
      if (typeof newId !== 'string' || !newId) return;
      let touched = 0;
      for (const env of envelopes) {
        if (env && env.payload && env.payload.device_id === TEMPORARY_ID_VALUE) {
          env.payload.device_id = newId;
          if (newTypeNumeric !== undefined) env.payload.t = newTypeNumeric;
          touched++;
        }
      }
      if (touched > 0) schedulePersist();
      if (tabStorage) {
        takeHandedOver(false, { newId, newTypeNumeric }).catch((e) => logger.debug?.(`rewriteDeviceId, the shared requests could not be taken over:[${e}]`));
      }
    },

    /**
     * Rewrite payload.app_key of every queued envelope that carries one to
     * the supplied value (replaceAllAppKeysInQueueWithCurrentAppKey), also of
     * those in the shared list.
     *
     * @param {string} newAppKey
     */
    rewriteAppKey(newAppKey) {
      if (typeof newAppKey !== 'string' || !newAppKey) return;
      let touched = 0;
      const rewrite = (env) => {
        if (env && env.payload && env.payload.app_key !== undefined) {
          env.payload.app_key = newAppKey;
          touched++;
        }
        return env;
      };
      envelopes.forEach(rewrite);
      if (touched > 0) schedulePersist();
      changeShared((list) => list.map(rewrite));
    },

    /**
     * Drop every envelope whose payload.app_key differs from the current
     * app key (removeDifferentAppKeysFromQueue), also from the shared list. An
     * envelope without one gets the current app key when it is sent, so it is
     * kept.
     *
     * @param {string} currentAppKey
     * @returns {number} number of this tab's envelopes dropped
     */
    removeDifferentAppKeys(currentAppKey) {
      if (typeof currentAppKey !== 'string' || !currentAppKey) return 0;
      const isCurrent = (env) => {
        const ak = env?.payload?.app_key;
        return ak === undefined || ak === currentAppKey;
      };
      const before = envelopes.length;
      envelopes = envelopes.filter(isCurrent);
      const dropped = before - envelopes.length;
      if (dropped > 0) schedulePersist();
      changeShared((list) => list.filter(isCurrent));
      releaseWaiters();
      return dropped;
    },

    /**
     * Discard every queued envelope, also those in the shared list. The
     * companion `flushQueues()` clears both request and event queues; the
     * client routes the event-queue clear separately.
     */
    clearAll() {
      changeShared(() => []);
      if (envelopes.length) {
        envelopes = [];
        runtime.clear();
        schedulePersist();
      }
      releaseWaiters();
    },

    flushPersist,

    /**
     * The page is being left: store the queue now. A tab with its own
     * storage hands every request over to the shared list, so that another
     * tab or the next page load sends them.
     * @returns {Promise<void>}
     */
    async leave() {
      // the request on its way has almost always reached the server already, the next page would send it a second time
      if (!tabStorage && inFlight !== null) envelopes = envelopes.filter((env) => env.id !== inFlight);
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      if (!tabStorage) {
        await storage.set(queueStorageKey, JSON.stringify(envelopes.filter(isStored)));
        return;
      }
      await handOverAll();
    },

    /**
     * Tell the site's other tabs that this tab is about to change the device
     * ID or the profile, so they leave what they have not sent; collect that
     * for a moment, then send it before the change. A tab in the background
     * takes nothing and leaves its own requests behind those of the others.
     * @param {string} [newId] - the device ID after a device ID change
     * @param {number} [newTypeNumeric] - the numeric type of that device ID
     */
    announceChange(newId, newTypeNumeric) {
      if (!tabStorage || halted) return;
      const signal = { at: Date.now() };
      if (typeof newId === 'string') {
        signal.id = newId;
        signal.t = newTypeNumeric;
      }
      Promise.resolve(storage.set(signalKey, JSON.stringify(signal)))
        .catch((e) => logger.warn(`announceChange, could not tell the other tabs:[${e}]`));
      collectUntil = signal.at + TAB_COLLECT_MS;
      if (collectTimer) sdkClearTimeout(collectTimer);
      collectTimer = sdkSetTimeout(() => {
        collectTimer = null;
        collectUntil = 0;
        if (halted) return;
        if (hidden()) {
          handOver().catch(() => { /* kept in the tab */ });
          return;
        }
        takeHandedOver(true).then(sendNextRightAway, () => { /* kept in the shared list */ });
      }, TAB_COLLECT_MS);
    },

    /**
     * Another tab is about to change the device ID or the profile: leave what
     * this tab has not sent, its pending events packed under the current
     * device ID, for that tab to send before its change.
     * @returns {Promise<void>}
     */
    leaveForChangingTab() {
      return handOverAll({ forChangingTab: true });
    },

    /**
     * Send nothing of this tab's own for a moment after another tab changed
     * the device ID, so that tab's change reaches the server first; then send
     * everything held back at once.
     */
    pauseForOtherTab() {
      if (!tabStorage || halted) return;
      pausedUntil = Date.now() + TAB_PAUSE_MS;
      if (pauseTimer) sdkClearTimeout(pauseTimer);
      pauseTimer = sdkSetTimeout(() => {
        pauseTimer = null;
        pausedUntil = 0;
        releaseWaiters();
        if (halted) return;
        if (envelopes.length) sendUpTo(envelopes[envelopes.length - 1], true);
      }, TAB_PAUSE_MS);
    },

    /**
     * Whether a request outside the queue has to wait: while another tab
     * changes the device ID, or while a merge into its device ID is unsent,
     * here or in the shared list, as a request for a device ID the server
     * has not seen creates that user.
     * @param {string} [deviceId] - the device ID of that request
     * @returns {boolean}
     */
    /**
     * A promise that resolves once a request outside the queue for the given
     * device ID may be sent (see mustWait), or null when it may go now.
     * @param {string} [deviceId]
     * @returns {Promise<void>|null}
     */
    whenMayProceed(deviceId) {
      if (halted || !api.mustWait(deviceId)) return null;
      return new Promise((resolve) => { waiters.push({ id: deviceId, resolve }); });
    },

    mustWait(deviceId) {
      if (cfg.testMode) return false;
      if (Date.now() < pausedUntil) return true;
      return someWaits((env) => isMerge(env) && env.payload.device_id === deviceId);
    },

    /**
     * Whether a merge request waits to be sent, for whatever device ID.
     * @returns {boolean} true while one waits
     */
    hasUnsentMerge() { return someWaits(isMerge); },

    /**
     * The page went to the background: send everything now, as the browser
     * slows a tab in the background down and a phone can close it without a
     * further event; while sending is not possible, hand it over instead.
     */
    tabHidden() {
      if (halted) return;
      try { flushEvents(); } catch (e) { logger.debug?.(`sendWhenLeft, the pending events could not be packed:[${e}]`); }
      if (!envelopes.length) return;
      if (!canSendNow() || waitingToRetry) {
        handOverAll().catch(() => { /* kept in the tab */ });
        return;
      }
      sendUpTo(envelopes[envelopes.length - 1], true);
    },

    /** The page came to the front: take over what the other tabs left. */
    tabVisible() {
      takeHandedOver(true).catch(() => { /* kept in the shared list */ });
    },

    /**
     * The page is shown again; after the back/forward cache, take back what
     * was handed over while it was cached.
     * @param {boolean} persisted - the page comes from the back/forward cache
     */
    pageShow(persisted) {
      if (persisted && !hidden()) takeHandedOver(true).catch(() => { /* kept in the shared list */ });
    },

    /** Another tab left its requests in the shared list, and this tab is in front. */
    sharedChanged() {
      takeHandedOver(true).catch(() => { /* kept in the shared list */ });
    },

    /**
     * Remove this tab's stored queue (halt deletes the stored data); at once
     * with a storage that is read and written synchronously.
     * @returns {Promise<void>}
     */
    async removeTabCopy() {
      if (!tabStorage) return;
      if (syncCapable) {
        tabStorage.removeSync(queueStorageKey);
        return;
      }
      await tabStorage.remove(queueStorageKey);
    },

    /**
     * Final teardown: clear the debounce timer and synchronously write the
     * current envelopes to storage. Async so callers (e.g. client.destroy)
     * can await durability before returning. Collapses what was previously
     * a separate `flushPersist + destroy` pair into a single atomic step so
     * envelopes pushed by DESTROY-bus listeners (e.g. eventQueue flushing
     * pending events) are guaranteed to land on disk. A tab with its own
     * storage hands its requests over to the shared list.
     */
    async destroy() {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      if (collectTimer) { sdkClearTimeout(collectTimer); collectTimer = null; }
      if (pauseTimer) { sdkClearTimeout(pauseTimer); pauseTimer = null; }
      try {
        if (tabStorage) await handOver({ includeInFlight: true });
        else await storage.set(queueStorageKey, JSON.stringify(envelopes.filter(isStored)));
      } catch (e) { logger.warn('final persist on destroy failed', e); }
    },
  };
  drain = () => api.drainBody();
  // a page the visitor has not opened yet does not have the storage of its tab, so its queue is loaded when they open it
  if (!cfg.startWhen) loadAtStart();
  return api;
}
