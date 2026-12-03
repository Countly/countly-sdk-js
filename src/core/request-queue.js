import { BusEvent, TEMPORARY_ID_VALUE } from './constants.js';
import { WIRE_KEY } from './request-builder.js';
import { sdkSetTimeout, sdkClearTimeout } from './zone-free.js';

const storageKey = (appKey) => `countly:${appKey}:queue`;
const PERSIST_DEBOUNCE_MS = 100;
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

  const readList = async (from) => {
    let raw;
    try { raw = await from.get(queueStorageKey); } catch { return []; }
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  };

  const isTempEnvelope = (env) => !!(env && env.payload && env.payload.device_id === TEMPORARY_ID_VALUE);

  /**
   * Move this tab's requests to the shared list (merged, without duplicates)
   * and keep the rest in the tab's storage.
   * @param {boolean} includeInFlight - the page is left: the request being sent moves too
   * @returns {Promise<void>}
   */
  const handOver = async (includeInFlight) => {
    const moving = envelopes.filter((env) => includeInFlight || env.id !== inFlight);
    if (moving.length) {
      const shared = await readList(storage);
      const sharedIds = new Set(shared.map((env) => env && env.id));
      await storage.set(queueStorageKey, JSON.stringify(shared.concat(moving.filter((env) => !sharedIds.has(env.id)))));
      const movedIds = new Set(moving.map((env) => env.id));
      envelopes = envelopes.filter((env) => !movedIds.has(env.id));
      for (const id of movedIds) runtime.delete(id);
    }
    await tabStorage.set(queueStorageKey, JSON.stringify(envelopes));
  };

  /**
   * Take requests over from the shared list, ahead of this tab's own ones.
   * Requests with the offline placeholder ID stay there, unless this tab
   * has just left offline mode with `newId`.
   * @param {{ newId?: string, newTypeNumeric?: number }} [exit]
   * @returns {Promise<void>}
   */
  const adoptShared = async (exit) => {
    const shared = await readList(storage);
    if (!shared.length) return;
    const take = [];
    const keep = [];
    for (const env of shared) {
      if (!env || typeof env !== 'object') continue;
      if (isTempEnvelope(env) && !(exit && exit.newId)) keep.push(env);
      else take.push(env);
    }
    if (!take.length) return;
    if (keep.length) await storage.set(queueStorageKey, JSON.stringify(keep));
    else await storage.remove(queueStorageKey);
    for (const env of take) {
      if (exit && exit.newId && isTempEnvelope(env)) {
        env.payload.device_id = exit.newId;
        if (exit.newTypeNumeric !== undefined) env.payload.t = exit.newTypeNumeric;
      }
    }
    const ownIds = new Set(envelopes.map((env) => env.id));
    envelopes = take.filter((env) => !ownIds.has(env.id)).concat(envelopes);
    schedulePersist();
  };

  /**
   * Store the queue: in the tab's storage while it can send, otherwise in the shared list.
   * @returns {Promise<void>}
   */
  const writeQueue = () => {
    if (!tabStorage) return Promise.resolve(storage.set(queueStorageKey, JSON.stringify(envelopes)));
    if (canSendNow()) return Promise.resolve(tabStorage.set(queueStorageKey, JSON.stringify(envelopes)));
    return handOver(false);
  };

  const schedulePersist = () => {
    if (halted) return;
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
        return false;
      } finally {
        inFlight = null;
        inFlightEnvelope = null;
        currentDrain = null;
      }
    })();
    return currentDrain;
  };

  return {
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
      if (tabStorage) {
        const own = await readList(tabStorage);
        const ownIds = new Set(envelopes.map((env) => env.id));
        envelopes = own.filter((env) => env && !ownIds.has(env.id)).concat(envelopes);
        if (canSendNow()) await adoptShared();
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
    },

    halt()   { halted = true; },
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
     */
    patchQueuedMetrics(fields) {
      if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) return;
      let touched = 0;
      for (const env of envelopes) {
        const p = env && env.payload;
        if (p && p.begin_session !== undefined && p.metrics && typeof p.metrics === 'object') {
          Object.assign(p.metrics, fields);
          touched++;
        }
      }
      if (touched > 0) schedulePersist();
    },

    async drainOnce() {
      if (halted) return;
      if (isBlocked()) return;
      if (cfg.offlineMode || cfg.testMode) return;
      if (typeof isDeviceTemporary === 'function' && isDeviceTemporary()) return;
      if (backoff.isPaused()) return;
      if (Date.now() < failTimeout) return;
      if (Date.now() < holdUntil) return;
      if (inFlight !== null) {
        if (currentDrain) await currentDrain;
        return;
      }
      if (tabStorage && canSendNow()) await adoptShared();
      if (halted || inFlight !== null) return;
      const evicted = ageEvictHead();
      if (evicted) return;
      if (!envelopes.length) return;
      await sendHead('send_request_queue');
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
        adoptShared({ newId, newTypeNumeric }).catch((e) => logger.debug?.(`rewriteDeviceId, the shared requests could not be taken over:[${e}]`));
      }
    },

    /**
     * Rewrite payload.app_key of every queued envelope that carries one to
     * the supplied value (replaceAllAppKeysInQueueWithCurrentAppKey).
     *
     * @param {string} newAppKey
     */
    rewriteAppKey(newAppKey) {
      if (typeof newAppKey !== 'string' || !newAppKey) return;
      let touched = 0;
      for (const env of envelopes) {
        if (env && env.payload && env.payload.app_key !== undefined) {
          env.payload.app_key = newAppKey;
          touched++;
        }
      }
      if (touched > 0) schedulePersist();
    },

    /**
     * Drop every envelope whose payload.app_key differs from the current
     * app key (removeDifferentAppKeysFromQueue). An envelope without one gets
     * the current app key when it is sent, so it is kept.
     *
     * @param {string} currentAppKey
     * @returns {number} number of envelopes dropped
     */
    removeDifferentAppKeys(currentAppKey) {
      if (typeof currentAppKey !== 'string' || !currentAppKey) return 0;
      const before = envelopes.length;
      envelopes = envelopes.filter((env) => {
        const ak = env?.payload?.app_key;
        return ak === undefined || ak === currentAppKey;
      });
      const dropped = before - envelopes.length;
      if (dropped > 0) schedulePersist();
      return dropped;
    },

    /**
     * Discard every queued envelope. The
     * companion `flushQueues()` clears both request and event queues; the
     * client routes the event-queue clear separately.
     */
    clearAll() {
      if (envelopes.length === 0) return;
      envelopes = [];
      runtime.clear();
      schedulePersist();
    },

    flushPersist,

    /**
     * The page is being left: store the queue now. A tab with its own
     * storage hands every request over to the shared list, so that another
     * tab or the next page load sends them.
     * @returns {Promise<void>}
     */
    async leave() {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      if (!tabStorage) {
        await storage.set(queueStorageKey, JSON.stringify(envelopes));
        return;
      }
      await handOver(true);
    },

    /**
     * Remove this tab's stored queue (halt deletes the stored data).
     * @returns {Promise<void>}
     */
    async removeTabCopy() {
      if (tabStorage) await tabStorage.remove(queueStorageKey);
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
      try {
        if (tabStorage) await handOver(true);
        else await storage.set(queueStorageKey, JSON.stringify(envelopes));
      } catch (e) { logger.warn('final persist on destroy failed', e); }
    },
  };
}
