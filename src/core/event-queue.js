import { BusEvent } from './constants.js';
import { sdkSetTimeout, sdkClearTimeout } from './zone-free.js';

const storageKey = (appKey) => `countly:${appKey}:eventQueue`;
const PERSIST_DEBOUNCE_MS = 100;
/** The buffer never holds more: at this many events they are moved into a request (guide § Event Queue). */
const MAX_EVENTS = 1000;

/**
 * Internal events that report an answered or closed feedback widget or a
 * tapped notification. Recording one moves the event queue into a request
 * right away (guide § Events, Immediate Flush Events).
 */
const IMMEDIATE_FLUSH_KEYS = new Set(['[CLY]_nps', '[CLY]_survey', '[CLY]_star_rating', '[CLY]_push_action']);

/**
 * Synchronous constructor for the event buffer. Events accumulate in memory
 * until the batch threshold is hit (or a FLUSH/DESTROY is emitted), at which
 * point the whole buffer is folded into a single /i request via buildRequest.
 *
 * When `storage` + `appKey` are supplied the buffer is mirrored to storage so
 * events buffered when a page/process closes survive a reload — mirrors the
 * request-queue persistence pattern. Persistence is a strict NO-OP when either
 * is absent/falsy, so lightweight (storage-less) setups stay pure in-memory.
 *
 * @param {Object} args
 * @param {number | (() => number)} args.maxEventBatchSize
 * @param {ReturnType<typeof import('./bus.js').createBus>} args.bus
 * @param {(req: any) => void} args.pushRequest
 * @param {(events: any[]) => any} args.buildRequest
 * @param {import('./types.js').Storage} [args.storage]
 * @param {string} [args.appKey]
 * @param {any[]} [args.initialBuffer] - pre-resolved persisted events for
 *   platforms with SYNCHRONOUS storage (the legacy browser build): legacy
 *   callers act synchronously right after init (change_id's event fold), so
 *   the previous session's buffer must already be in memory — the legacy SDK
 *   read cly_event synchronously at init. When seeded, rehydrate() skips its
 *   disk merge (the seed IS the disk state; merging would double the events).
 * @param {() => boolean} [args.isBlocked] - visitor-level tracking gate (bot /
 *   opt-out): while true, pushed events are dropped before any hook runs.
 * @param {number} [args.persistDebounceMs] - how long the buffer waits before
 *   it is stored after a change (100 ms by default)
 */
export function createEventQueue({ maxEventBatchSize, bus, pushRequest, buildRequest, buildClearRequest, storage, appKey, initialBuffer, clearStoredID, filterEvent, onBeforeEvent, onEventDropped, isBlocked, persistDebounceMs }) {
  const blocked = typeof isBlocked === 'function' ? isBlocked : () => false;
  const persistDelay = typeof persistDebounceMs === 'number' && persistDebounceMs >= 0 ? persistDebounceMs : PERSIST_DEBOUNCE_MS;
  const buffer = [];
  const resolveMaxBatch = () =>
    (typeof maxEventBatchSize === 'function' ? maxEventBatchSize() : maxEventBatchSize);
  const seededFromDisk = Array.isArray(initialBuffer) && initialBuffer.length > 0;
  if (seededFromDisk) buffer.push(...initialBuffer);

  let clearPending = null;
  const persistent = !!storage && !!appKey;
  let persistTimer = null;

  let inMemoryOnly = false;
  const schedulePersist = () => {
    if (!persistent || inMemoryOnly) return;
    if (persistDelay === 0) {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      Promise.resolve(storage.set(storageKey(appKey), JSON.stringify(buffer))).catch(() => { /* best-effort */ });
      return;
    }
    if (persistTimer) return;
    persistTimer = sdkSetTimeout(() => {
      persistTimer = null;
      Promise.resolve(storage.set(storageKey(appKey), JSON.stringify(buffer))).catch(() => { /* best-effort */ });
    }, persistDelay);
  };

  const flush = (maxBatch) => {
    if (!buffer.length) return;
    const n = (typeof maxBatch === 'number' && maxBatch > 0 && buffer.length > maxBatch)
      ? maxBatch
      : buffer.length;
    const events = buffer.splice(0, n);
    pushRequest(buildRequest(events));
    schedulePersist();
  };
  const flushAll = () => flush();
  bus.on(BusEvent.FLUSH, flushAll);
  bus.on(BusEvent.DESTROY, flushAll);
  return {
    push(event, meta) {
      if (blocked()) return;
      if (typeof onBeforeEvent === 'function') onBeforeEvent();
      if (typeof filterEvent === 'function') {
        const out = filterEvent(event);
        if (out === null) {
          if (typeof onEventDropped === 'function') onEventDropped(event);
          return;
        }
        if (out && typeof out === 'object') event = out;
      }
      buffer.push(event);
      schedulePersist();
      bus.emit(BusEvent.EVENT_QUEUED, { event, originalKey: meta && meta.originalKey, originalViewName: meta && meta.originalViewName });
      if (IMMEDIATE_FLUSH_KEYS.has(event.key) || buffer.length >= resolveMaxBatch() || buffer.length >= MAX_EVENTS) flush();
    },
    flush,
    /**
     * Keep the events that come from now on in memory only, or store them
     * again. The events recorded before go into a request first.
     * @param {boolean} value
     */
    keepInMemory(value) {
      if (value === inMemoryOnly) return;
      if (value && (buffer.length || persistTimer)) {
        flush();
        this.pausePersist();
      }
      inMemoryOnly = value;
      if (!value) schedulePersist();
    },
    /** Discard buffered events without flushing. Used by flushQueues(). */
    clear() { buffer.length = 0; schedulePersist(); },

    /**
     * Clear-flow step 2:
     * fold ONLY the previously-persisted events parked by the clear rehydrate
     * into a single request, built under the OLD identity (`oldState`, passed
     * by the device-id clear flow). The OLD id rides EXPLICITLY via
     * buildClearRequest rather than via the live device-id state, so the live
     * state can stay the fresh (temporary/sync-init) identity throughout the
     * async clear flow — concurrent enqueues (e.g. the heartbeat folding a
     * post-init event) then deterministically carry the FRESH `t`
     * (device_id_init_scenarios.cy.js test 59 race). The live in-memory buffer
     * — events the host buffered AFTER init — is untouched, so it later ships
     * under the FRESH id. No-op when nothing was parked (e.g. cleared storage /
     * non-clear boot). Falls back to buildRequest when no oldState/builder is
     * available (storage-less / unit setups).
     *
     * @param {{ id: string, type: string }} [oldState] resolved stored identity
     */
    flushClearPending(oldState) {
      if (!clearPending || clearPending.length === 0) { clearPending = null; return; }
      const events = clearPending;
      clearPending = null;
      const req = (oldState && typeof buildClearRequest === 'function')
        ? buildClearRequest(events, oldState)
        : buildRequest(events);
      pushRequest(req);
    },
    length() { return buffer.length; },
    /**
     * Shallow copy of the current in-memory buffer. Exposed for legacy
     * queue-inspection (`Countly._internals.getLocalQueues()`) so the cypress
     * harness can read live state without waiting on the persist debounce.
     */
    snapshot() { return buffer.slice(); },

    /**
     * Read persisted events from storage; prepend them in front of any
     * in-memory events pushed before rehydrate completes (preserves order:
     * older-on-disk first, then newer-in-memory). No-op when non-persistent.
     * Does NOT auto-flush — a rehydrated over-threshold buffer drains on the
     * next push/FLUSH like any other.
     */
    async rehydrate() {
      if (!persistent) return;
      if (seededFromDisk) {
        schedulePersist();
        return;
      }
      let persisted;
      try { persisted = await storage.get(storageKey(appKey)); }
      catch { return; }
      if (!persisted) return;
      let arr;
      try { arr = JSON.parse(persisted); }
      catch {
        try { await storage.remove(storageKey(appKey)); }
        catch { /* best-effort */ }
        buffer.length = 0;
        return;
      }
      if (!Array.isArray(arr) || arr.length === 0) return;
      if (clearStoredID) {
        clearPending = arr;
        try { await storage.set(storageKey(appKey), JSON.stringify(buffer)); }
        catch { /* best-effort */ }
        return;
      }
      buffer.unshift(...arr);
      schedulePersist();
    },

    /**
     * Quiesce persistence on halt: cancel the
     * debounce timer and write the CURRENT buffer to storage immediately, so a
     * halted client leaves the event queue durably persisted (the device_id.cy.js
     * "event queue is kept across halt" contract) WITHOUT a later debounce tick
     * leaking a write onto a freshly re-initialised client's shared storage.
     * Unlike destroy() this does NOT flush the buffer into the request queue —
     * the events stay buffered for the next init to re-read. No-op when
     * non-persistent.
     */
    pausePersist() {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      if (!persistent || inMemoryOnly) return;
      try { Promise.resolve(storage.set(storageKey(appKey), JSON.stringify(buffer))).catch(() => { /* best-effort */ }); }
      catch { /* best-effort */ }
    },

    /**
     * Explicitly remove the FLUSH/DESTROY bus subscriptions installed by the
     * constructor. The client calls this during teardown to make the
     * unsubscribe contract explicit; `bus.clearAll()` would catch the same
     * subscriptions implicitly, but being explicit lets the eventQueue be
     * disposed independently of the bus.
     */
    unsubscribe() {
      bus.off(BusEvent.FLUSH, flushAll);
      bus.off(BusEvent.DESTROY, flushAll);
    },

    /**
     * Final teardown: cancel the debounce timer and synchronously write the
     * current buffer to storage. Async so callers (e.g. client.destroy) can
     * await durability before returning. By the time the client calls this the
     * DESTROY-bus flush has already emptied the buffer, so this typically
     * writes `[]` — which prevents double-send on the next boot. No-op when
     * non-persistent.
     */
    async destroy() {
      if (persistTimer) { sdkClearTimeout(persistTimer); persistTimer = null; }
      if (!persistent || inMemoryOnly) return;
      try { await storage.set(storageKey(appKey), JSON.stringify(buffer)); }
      catch { /* best-effort final persist */ }
    },
  };
}
