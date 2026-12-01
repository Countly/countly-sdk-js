import { describe, it, expect, vi, afterEach } from 'vitest';
import { createEventQueue } from '../../../src/core/event-queue.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent } from '../../../src/core/constants.js';

const setup = () => {
  const pushed = [];
  const bus = createBus();
  const q = createEventQueue({
    maxEventBatchSize: 3,
    bus,
    pushRequest: (req) => pushed.push(req),
    buildRequest: (events) => ({ payload: { events } }),
  });
  return { q, bus, pushed };
};

describe('EventQueue', () => {
  it('flushes when threshold reached', () => {
    const { q, pushed } = setup();
    q.push({ key: 'a' });
    q.push({ key: 'b' });
    q.push({ key: 'c' });
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events.map(e => e.key)).toEqual(['a', 'b', 'c']);
  });

  it('flushes on BusEvent.FLUSH with whatever is buffered', () => {
    const { q, bus, pushed } = setup();
    q.push({ key: 'a' });
    bus.emit(BusEvent.FLUSH);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events).toHaveLength(1);
  });

  it('flushes on BusEvent.DESTROY', () => {
    const { q, bus, pushed } = setup();
    q.push({ key: 'a' });
    bus.emit(BusEvent.DESTROY);
    expect(pushed).toHaveLength(1);
  });

  it('does nothing if no events buffered', () => {
    const { bus, pushed } = setup();
    bus.emit(BusEvent.FLUSH);
    expect(pushed).toHaveLength(0);
  });
});

describe('EventQueue persistence', () => {
  afterEach(() => vi.useRealTimers());

  const setupPersistent = (storage, { maxEventBatchSize = 100, appKey = 'K' } = {}) => {
    const pushed = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize,
      bus,
      storage,
      appKey,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    return { q, bus, pushed };
  };

  it('push persists the buffer to countly:<appKey>:eventQueue (after debounce)', async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const { q } = setupPersistent(storage);
    q.push({ key: 'a' });
    q.push({ key: 'b' });
    // Nothing written yet — persist is debounced.
    expect(await storage.get('countly:K:eventQueue')).toBeNull();
    vi.advanceTimersByTime(100);
    const persisted = JSON.parse(await storage.get('countly:K:eventQueue'));
    expect(persisted.map(e => e.key)).toEqual(['a', 'b']);
  });

  it('rehydrate restores persisted events (prepended) into a fresh queue', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'old1' }, { key: 'old2' }]));
    const { q } = setupPersistent(storage);
    q.push({ key: 'new' });                      // pushed before rehydrate completes
    await q.rehydrate();
    expect(q.length()).toBe(3);
    q.flush();
    // older-on-disk first, then newer-in-memory
  });

  it('clearStoredID: rehydrate parks disk events out of the live buffer; flushClearPending folds only those; post-init events stay', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'prev1' }, { key: 'prev2' }]));
    const pushed = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 100, bus, storage, appKey: 'K', clearStoredID: true,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    // Host buffers a NEW event after init, before rehydrate completes.
    q.push({ key: 'postInit' });
    await q.rehydrate();
    // Disk events are parked, NOT merged into the live buffer.
    expect(q.length()).toBe(1);
    expect(q.snapshot().map(e => e.key)).toEqual(['postInit']);
    // flushClearPending folds ONLY the previous-session events (ship under old id).
    q.flushClearPending();
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events.map(e => e.key)).toEqual(['prev1', 'prev2']);
    // The post-init event remains for the fresh id (a later FLUSH ships it).
    bus.emit(BusEvent.FLUSH);
    expect(pushed).toHaveLength(2);
    expect(pushed[1].payload.events.map(e => e.key)).toEqual(['postInit']);
  });

  it('clearStoredID: rehydrate clears the disk key after parking (prevents cross-reload re-send)', async () => {
    // Regression: after parking, the disk key must not still hold the previous-session
    // events — a later NON-clear init would re-seed them via readPersistedEventBufferSync /
    // rehydrate, causing cross-reload double-send.
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'prev1' }, { key: 'prev2' }]));
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 100, bus, storage, appKey: 'K', clearStoredID: true,
      pushRequest: () => {},
      buildRequest: (events) => ({ payload: { events } }),
    });
    await q.rehydrate();
    // Disk key must not still contain the old events — it must be absent or empty.
    const raw = await storage.get('countly:K:eventQueue');
    const onDisk = raw ? JSON.parse(raw) : [];
    expect(onDisk).toEqual([]);
  });

  it('clearStoredID: flushClearPending(oldState) builds the parked request under the OLD id via buildClearRequest (determinism: live state untouched)', async () => {
    // device_id_init_scenarios.cy.js test 59 race: the parked previous-session
    // events must ship under the OLD identity WITHOUT the live device-id state
    // ever holding it. flushClearPending receives the resolved oldState and
    // routes through buildClearRequest so the OLD id+t ride explicitly.
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'prev1' }]));
    const pushed = [];
    const clearCalls = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 100, bus, storage, appKey: 'K', clearStoredID: true,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events, device_id: 'FRESH' } }),
      buildClearRequest: (events, oldState) => {
        clearCalls.push(oldState);
        return { payload: { events, device_id: oldState.id, t: oldState.type === 'sdk-generated' ? 1 : 0 } };
      },
    });
    await q.rehydrate();
    q.flushClearPending({ id: 'OLDID', type: 'sdk-generated' });
    expect(clearCalls).toEqual([{ id: 'OLDID', type: 'sdk-generated' }]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.device_id).toBe('OLDID');
    expect(pushed[0].payload.t).toBe(1);
  });

  it('clearStoredID with no parked events: flushClearPending is a no-op', () => {
    const pushed = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 100, bus, storage: memoryStorage(), appKey: 'K', clearStoredID: true,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    q.flushClearPending();
    expect(pushed).toHaveLength(0);
  });

  it('rehydrate prepends in front of in-memory events preserving order on flush', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'old1' }, { key: 'old2' }]));
    const { q, bus, pushed } = setupPersistent(storage);
    q.push({ key: 'new' });
    await q.rehydrate();
    bus.emit(BusEvent.FLUSH);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events.map(e => e.key)).toEqual(['old1', 'old2', 'new']);
  });

  it('flush persists an empty buffer so flushed events are not re-restored', async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const { q } = setupPersistent(storage);
    q.push({ key: 'a' });
    q.flush();
    vi.advanceTimersByTime(100);
    const persisted = JSON.parse(await storage.get('countly:K:eventQueue'));
    expect(persisted).toEqual([]);
    // A fresh queue must not re-restore the flushed event.
    const { q: q2 } = setupPersistent(storage);
    await q2.rehydrate();
    expect(q2.length()).toBe(0);
  });

  it('pausePersist writes the CURRENT buffer and cancels the timer WITHOUT flushing it into a request', async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const { q, pushed } = setupPersistent(storage);
    q.push({ key: 'a' });
    q.pausePersist();
    // The event was NOT folded into a request (no flush on halt).
    expect(pushed).toHaveLength(0);
    expect(q.length()).toBe(1);
    // The current buffer was persisted immediately (no debounce wait needed).
    const persisted = JSON.parse(await storage.get('countly:K:eventQueue'));
    expect(persisted.map(e => e.key)).toEqual(['a']);
    // A later debounce tick must not fire (timer was cancelled).
    vi.advanceTimersByTime(200);
    expect(pushed).toHaveLength(0);
  });

  it('rehydrate silently recovers from corrupt JSON and removes the entry', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', 'not-json{');
    const { q } = setupPersistent(storage);
    await q.rehydrate();
    expect(q.length()).toBe(0);
    expect(await storage.get('countly:K:eventQueue')).toBeNull();
  });

  it('destroy cancels the debounce timer and writes the current buffer', async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const { q } = setupPersistent(storage);
    q.push({ key: 'a' });
    await q.destroy();
    const persisted = JSON.parse(await storage.get('countly:K:eventQueue'));
    expect(persisted.map(e => e.key)).toEqual(['a']);
  });

  it('rehydrate re-arms a persist so a mid-rehydrate timer flush cannot drop restored events', async () => {
    vi.useFakeTimers();
    const KEY = 'countly:K:eventQueue';
    const disk = { [KEY]: JSON.stringify([{ key: 'old1' }, { key: 'old2' }]) };
    // Controllable storage: `get` snapshots the value at call time but defers
    // resolution until we explicitly `resolveGet()`, letting us interleave the
    // debounce-timer flush between rehydrate's read and its continuation.
    let resolveGet;
    const storage = {
      get: (k) => { const v = disk[k] ?? null; return new Promise(r => { resolveGet = () => r(v); }); },
      set: (k, v) => { disk[k] = v; return Promise.resolve(); },
      remove: (k) => { delete disk[k]; return Promise.resolve(); },
    };
    const { q } = setupPersistent(storage);
    q.push({ key: 'new' });                       // arms debounce timer P (+100), buffer = [new]
    const p = q.rehydrate();                       // get() reads disk now (=[old1,old2]) but stays pending
    vi.advanceTimersByTime(100);                   // P fires "mid-rehydrate": disk clobbered to [new]
    expect(JSON.parse(disk[KEY]).map(e => e.key)).toEqual(['new']);
    resolveGet();                                  // rehydrate resumes with the original snapshot
    await p;                                        // buffer = [old1, old2, new]; fix re-arms persist
    vi.advanceTimersByTime(100);                   // reconcile persist fires
    // Disk reconciled with the merged buffer — restored events are not lost.
    expect(JSON.parse(disk[KEY]).map(e => e.key)).toEqual(['old1', 'old2', 'new']);
  });

  it('back-compat: with no storage/appKey, no persistence occurs and behavior is unchanged', async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const pushed = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 3,
      bus,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    q.push({ key: 'a' });
    q.push({ key: 'b' });
    vi.advanceTimersByTime(100);
    // No storage adapter was provided, so nothing should ever be written.
    expect(await storage.get('countly:K:eventQueue')).toBeNull();
    // rehydrate / destroy are safe no-ops.
    await expect(q.rehydrate()).resolves.toBeUndefined();
    await expect(q.destroy()).resolves.toBeUndefined();
    // In-memory batching still works.
    q.push({ key: 'c' });
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events.map(e => e.key)).toEqual(['a', 'b', 'c']);
  });
});

describe('EventQueue — initialBuffer (synchronous-storage platforms)', () => {
  it('seeds the buffer at construction so a synchronous flush right after init folds it', () => {
    const pushed = [];
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 10, bus,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
      initialBuffer: [{ key: 'persisted' }],
    });
    expect(q.snapshot().map(e => e.key)).toEqual(['persisted']);
    q.flush(); // synchronous caller (legacy change_id) right after init
    expect(pushed).toHaveLength(1);
    expect(pushed[0].payload.events.map(e => e.key)).toEqual(['persisted']);
  });

  it('rehydrate() skips the disk merge when seeded (no doubling)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:eventQueue', JSON.stringify([{ key: 'persisted' }]));
    const bus = createBus();
    const q = createEventQueue({
      maxEventBatchSize: 10, bus, storage, appKey: 'K',
      pushRequest: () => {},
      buildRequest: (events) => ({ payload: { events } }),
      initialBuffer: [{ key: 'persisted' }], // the same disk state, pre-resolved
    });
    await q.rehydrate();
    expect(q.snapshot().map(e => e.key)).toEqual(['persisted']); // once, not twice
  });
});
