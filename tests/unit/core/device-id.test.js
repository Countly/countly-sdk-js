import { describe, it, expect, vi } from 'vitest';
import { createDeviceIdManager } from '../../../src/core/device-id.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { DeviceIdType, DEVICE_ID_TYPE_TO_NUMERIC, TEMPORARY_ID_VALUE, BusEvent } from '../../../src/core/constants.js';

const setup = (config = {}) => {
  const storage = config.storage ?? memoryStorage();
  const bus = createBus();
  const mgr = createDeviceIdManager({ appKey: 'K', storage, bus, ...config });
  return { storage, bus, mgr };
};

describe('DeviceIdManager — resolution order', () => {
  it('uses stored ID over any config (after rehydrate)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored', type: DeviceIdType.SDK_GENERATED }));
    const { mgr } = setup({ storage, deviceId: 'configured', offlineMode: true });
    // Sync init uses config (since storage isn't read yet).
    expect(mgr.current()).toEqual({ id: 'configured', type: DeviceIdType.DEVELOPER_SUPPLIED });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'stored', type: DeviceIdType.SDK_GENERATED });
  });

  it('prefers config.deviceId over offlineMode when nothing stored', async () => {
    const { mgr } = setup({ deviceId: 'devid', offlineMode: true });
    expect(mgr.current()).toEqual({ id: 'devid', type: DeviceIdType.DEVELOPER_SUPPLIED });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'devid', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('uses TEMPORARY_ID when no stored and no deviceId provided but offlineMode true', async () => {
    const { mgr } = setup({ offlineMode: true });
    expect(mgr.current()).toEqual({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID });
  });

  it('generates a UUID when no stored / no config / no temp', async () => {
    const { mgr } = setup({});
    const cur = mgr.current();
    expect(cur.type).toBe(DeviceIdType.SDK_GENERATED);
    expect(cur.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('clearStoredID erases storage before resolution', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'old', type: DeviceIdType.SDK_GENERATED }));
    const { mgr } = setup({ storage, clearStoredID: true, deviceId: 'new' });
    expect(mgr.current()).toEqual({ id: 'new', type: DeviceIdType.DEVELOPER_SUPPLIED });
    await mgr.rehydrate();                                              // should NOT pick up the wiped old value
    expect(mgr.current()).toEqual({ id: 'new', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('stored TEMP id does NOT block a config deviceId — config id wins (ladder rung 3)', () => {
    const { mgr } = setup({
      initialDeviceState: { id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID },
      deviceId: 'cfg-id',
    });
    expect(mgr.current()).toEqual({ id: 'cfg-id', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('stored TEMP id with no config deviceId → stays temp (ladder rung 4)', () => {
    const { mgr } = setup({
      initialDeviceState: { id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID },
    });
    expect(mgr.current()).toEqual({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID });
  });

  it('stored REAL id wins over offlineMode (ladder rung 1)', () => {
    const { mgr } = setup({
      initialDeviceState: { id: 'stored-real', type: DeviceIdType.SDK_GENERATED },
      offlineMode: true,
    });
    expect(mgr.current()).toEqual({ id: 'stored-real', type: DeviceIdType.SDK_GENERATED });
  });

  it('offlineMode with nothing stored / no deviceId → temp (ladder rung 5)', () => {
    const { mgr } = setup({ offlineMode: true });
    expect(mgr.current()).toEqual({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID });
  });

  it('rehydrate does NOT adopt a stored TEMP over a config deviceId (config id wins)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID }));
    const { mgr } = setup({ storage, deviceId: 'cfg-id' });
    expect(mgr.current()).toEqual({ id: 'cfg-id', type: DeviceIdType.DEVELOPER_SUPPLIED });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'cfg-id', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('rehydrate DOES adopt a stored TEMP when no config deviceId (stays temp)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID }));
    const { mgr } = setup({ storage });           // sync-init → UUID; rehydrate adopts stored temp
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID });
  });
});

describe('DeviceIdManager — setID merge inference', () => {
  it('TEMPORARY_ID → real: temp-exit (merge:undefined) — legacy never merges from temp', () => {
    const { mgr, bus } = setup({ offlineMode: true });
    const events = [];
    bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID('new');
    expect(events[0]).toMatchObject({ before: TEMPORARY_ID_VALUE, after: 'new' });
    expect(events[0].merge).toBeUndefined();
  });

  it('SDK_GENERATED → real: merge:true', () => {
    const { mgr, bus } = setup({});
    const before = mgr.current().id;
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID('new');
    expect(events[0]).toMatchObject({ before, after: 'new', merge: true });
  });

  it('DEVELOPER_SUPPLIED → real: merge:false', () => {
    const { mgr, bus } = setup({ deviceId: 'old' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID('new');
    expect(events[0]).toMatchObject({ before: 'old', after: 'new', merge: false });
  });
});

describe('DeviceIdManager — changeDeviceID', () => {
  it('honours explicit merge flag', () => {
    const { mgr, bus } = setup({ deviceId: 'old' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.changeDeviceID('new', { merge: true });
    expect(events[0].merge).toBe(true);
  });
});

describe('DeviceIdManager — input validation', () => {
  it('setID warns + no-ops on undefined/null/empty string', () => {
    const logger = { warn: vi.fn() };
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus, logger, deviceId: 'orig' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));

    mgr.setID(undefined);
    mgr.setID(null);
    mgr.setID('');
    expect(mgr.current().id).toBe('orig');
    expect(events).toHaveLength(0);
    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(logger.warn.mock.calls[0][0]).toMatch(/setID, invalid id/);
  });

  it('changeDeviceID warns + no-ops on undefined/null/empty string', () => {
    const logger = { warn: vi.fn() };
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus, logger, deviceId: 'orig' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));

    mgr.changeDeviceID(undefined);
    mgr.changeDeviceID(null, { merge: true });
    mgr.changeDeviceID('');
    expect(mgr.current().id).toBe('orig');
    expect(events).toHaveLength(0);
    expect(logger.warn).toHaveBeenCalledTimes(3);
    expect(logger.warn.mock.calls[0][0]).toMatch(/changeDeviceID, invalid id/);
  });

  it('setID rejects non-string ids (number, object)', () => {
    const logger = { warn: vi.fn() };
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus, logger, deviceId: 'orig' });
    mgr.setID(123);
    mgr.setID({ id: 'x' });
    expect(mgr.current().id).toBe('orig');
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });
});

describe('DeviceIdManager — storage write failures', () => {
  it('setID: storage.set rejection is logged as an error with code e501 and state still updates', async () => {
    const failingStorage = {
      async get()    { return null; },
      async set()    { throw new Error('quota exceeded'); },
      async remove() {},
    };
    const logger = { error: vi.fn(), code: vi.fn() };
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: failingStorage, bus, logger, deviceId: 'old' });
    mgr.setID('new');
    // in-memory state updates synchronously regardless of storage outcome
    expect(mgr.current().id).toBe('new');
    // give the .catch microtask a chance to run
    await Promise.resolve(); await Promise.resolve();
    expect(logger.error).toHaveBeenCalled();
    expect(logger.error.mock.calls[0][0]).toBe('storage write failed');
    expect(logger.error.mock.calls[0][1]).toMatchObject({ key: 'countly:K:deviceId' });
    expect(logger.code).toHaveBeenCalledWith('e501');
  });
});

describe('TEMPORARY_ID_VALUE literal', () => {
  it('is the cross-SDK Countly placeholder [CLY]_temp_id', () => {
    expect(TEMPORARY_ID_VALUE).toBe('[CLY]_temp_id');
  });
});

describe('DeviceIdManager — reserved temp placeholder rejected as developer id', () => {
  it('setID/changeDeviceID reject the reserved temp placeholder as a developer id', () => {
    const { mgr, bus } = setup({ deviceId: 'real' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID(TEMPORARY_ID_VALUE);
    mgr.changeDeviceID(TEMPORARY_ID_VALUE, { merge: true });
    expect(events).toHaveLength(0);
    expect(mgr.current()).toEqual({ id: 'real', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });
});

describe('DeviceIdManager — same-id calls are silently ignored (guide + legacy :1577)', () => {
  it('setID with the current id: no event, no state change', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus, deviceId: 'same' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID('same');
    expect(events).toHaveLength(0);
    expect(mgr.current()).toMatchObject({ id: 'same', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('changeDeviceID with the current id: no event, regardless of merge flag', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus, deviceId: 'same' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.changeDeviceID('same');
    mgr.changeDeviceID('same', { merge: true });
    expect(events).toHaveLength(0);
    expect(mgr.current()).toMatchObject({ id: 'same', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });
});

describe('DeviceIdManager — rehydrate edge cases', () => {
  it('rehydrate: persists sync-init when nothing stored', async () => {
    const storage = memoryStorage();
    const { mgr } = setup({ storage, deviceId: 'fresh' });
    await mgr.rehydrate();
    const persisted = JSON.parse(await storage.get('countly:K:deviceId'));
    expect(persisted).toEqual({ id: 'fresh', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('rehydrate: replaces corrupt JSON with sync-init value', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', 'not-json{');
    const { mgr } = setup({ storage, deviceId: 'fresh' });
    await mgr.rehydrate();
    expect(mgr.current().id).toBe('fresh');
    const persisted = JSON.parse(await storage.get('countly:K:deviceId'));
    expect(persisted.id).toBe('fresh');
  });

  it('rehydrate: no-op when stored matches sync-init', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'same', type: DeviceIdType.DEVELOPER_SUPPLIED }));
    const { mgr, bus } = setup({ storage, deviceId: 'same' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    await mgr.rehydrate();
    expect(events).toHaveLength(0);
  });

  it('rehydrate: normalizes a bogus stored `type` to SDK_GENERATED', async () => {
    // Storage tampering / older versions could carry an out-of-spec `type`
    // value. We whitelist against DeviceIdType so downstream consumers (e.g.
    // request-builder's numeric `t` mapping) never observe an unknown enum.
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'tampered', type: 'not-a-real-type' }));
    const { mgr } = setup({ storage });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'tampered', type: DeviceIdType.SDK_GENERATED });
  });
});

describe('DeviceIdManager — initialDeviceState (synchronous-storage platforms)', () => {
  it('pre-resolved stored identity wins over deviceId/offlineMode (stored-wins)', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus,
      deviceId: 'config-id', offlineMode: true,
      initialDeviceState: { id: 'stored-id', type: DeviceIdType.SDK_GENERATED },
    });
    expect(mgr.current()).toEqual({ id: 'stored-id', type: DeviceIdType.SDK_GENERATED });
  });

  it('rehydrate() no-ops (no event) when the stored value matches the pre-resolved state', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored-id', type: 'sdk-generated' }));
    const bus = createBus();
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    const mgr = createDeviceIdManager({
      appKey: 'K', storage, bus,
      initialDeviceState: { id: 'stored-id', type: 'sdk-generated' },
    });
    await mgr.rehydrate();
    expect(events).toHaveLength(0);
    expect(mgr.current().id).toBe('stored-id');
  });

  it('invalid initialDeviceState (empty id / unknown type) falls through safely', () => {
    const bus = createBus();
    const empty = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus, deviceId: 'config-id',
      initialDeviceState: { id: '' },
    });
    expect(empty.current()).toEqual({ id: 'config-id', type: DeviceIdType.DEVELOPER_SUPPLIED });
    const weird = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus,
      initialDeviceState: { id: 'x', type: 'no-such-type' },
    });
    expect(weird.current()).toEqual({ id: 'x', type: DeviceIdType.SDK_GENERATED });
  });
});

describe('DeviceIdManager — initialDeviceState × clearStoredID (final-review pin)', () => {
  it('clearStoredID ignores initialDeviceState for the post-clear identity (guide step 4: fresh acquisition)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored-id', type: 'sdk-generated' }));
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage, bus, clearStoredID: true,
      initialDeviceState: { id: 'stored-id', type: 'sdk-generated' },
    });
    // sync-init must NOT adopt the pre-resolved stored identity under clear
    expect(mgr.current().id).not.toBe('stored-id');
    await mgr.rehydrate();
    expect(mgr.current().id).not.toBe('stored-id'); // fresh id persisted, stored id gone
  });
});

describe('DeviceIdManager — temporary-id mode', () => {
  it('enterTemporaryIdMode: temp state, emits merge:false (a change without merge) with real before-id', () => {
    const { mgr, bus } = setup({ deviceId: 'real' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.enterTemporaryIdMode();
    expect(mgr.current()).toEqual({ id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID });
    expect(mgr.isTemporary()).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ before: 'real', after: TEMPORARY_ID_VALUE, merge: false });
  });

  it('enterTemporaryIdMode is idempotent (legacy :1372 guard) — no second emit', () => {
    const { mgr, bus } = setup({ offlineMode: true });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.enterTemporaryIdMode();
    expect(events).toHaveLength(0);
    expect(mgr.isTemporary()).toBe(true);
  });

  it('exitTemporaryIdMode(newId): DEVELOPER_SUPPLIED, emits merge:undefined, persists', async () => {
    const { mgr, bus, storage } = setup({ offlineMode: true });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.exitTemporaryIdMode('supplied');
    expect(mgr.current()).toEqual({ id: 'supplied', type: DeviceIdType.DEVELOPER_SUPPLIED });
    expect(events[0]).toMatchObject({ before: TEMPORARY_ID_VALUE, after: 'supplied' });
    expect(events[0].merge).toBeUndefined();
    await Promise.resolve(); // let fire-and-forget persist settle
    expect(JSON.parse(await storage.get('countly:K:deviceId'))).toEqual({ id: 'supplied', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it('exitTemporaryIdMode() without id re-adopts the pre-offline identity — id AND type (legacy :5431-5438; spec test 7)', () => {
    const { mgr } = setup({});                       // SDK_GENERATED uuid
    const original = mgr.current();
    mgr.enterTemporaryIdMode();
    mgr.exitTemporaryIdMode();
    expect(mgr.current()).toEqual(original);
  });

  it('exitTemporaryIdMode() without id and without a previous identity generates a UUID (legacy :1402/:1406)', () => {
    const { mgr } = setup({ offlineMode: true });  // booted temp — no previousState
    mgr.exitTemporaryIdMode();
    const cur = mgr.current();
    expect(cur.type).toBe(DeviceIdType.SDK_GENERATED);
    expect(cur.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('exitTemporaryIdMode no-ops when not temporary', () => {
    const { mgr, bus } = setup({ deviceId: 'real' });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.exitTemporaryIdMode('x');
    expect(events).toHaveLength(0);
    expect(mgr.current().id).toBe('real');
  });

  it('setID during temp mode routes through the exit — merge:undefined, NO merge inference (legacy set_id→change_id→disable_offline_mode :1550-1556→:1570-1573)', () => {
    const { mgr, bus } = setup({ offlineMode: true });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.setID('new');
    expect(mgr.current()).toEqual({ id: 'new', type: DeviceIdType.DEVELOPER_SUPPLIED });
    expect(events[0].merge).toBeUndefined();
  });

  it('changeDeviceID during temp mode ignores the explicit merge flag (legacy offline short-circuit :1570-1573)', () => {
    const { mgr, bus } = setup({ offlineMode: true });
    const events = []; bus.on(BusEvent.DEVICE_ID_CHANGED, e => events.push(e));
    mgr.changeDeviceID('new', { merge: true });
    expect(events[0]).toMatchObject({ before: TEMPORARY_ID_VALUE, after: 'new' });
    expect(events[0].merge).toBeUndefined();        // NOT true — no old_device_id request from temp
  });

  it('previousState survives setID-driven exit only via enter (re-enter captures the new identity)', () => {
    const { mgr } = setup({ deviceId: 'first' });
    mgr.enterTemporaryIdMode();
    mgr.setID('second');                            // exit via short-circuit
    mgr.enterTemporaryIdMode();                     // captures 'second'
    mgr.exitTemporaryIdMode();
    expect(mgr.current()).toEqual({ id: 'second', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });

  it("exitTemporaryIdMode('') treats empty string as no-id and re-adopts the previous identity", () => {
    const { mgr } = setup({ deviceId: 'real' });
    mgr.enterTemporaryIdMode();
    mgr.exitTemporaryIdMode('');
    expect(mgr.current()).toEqual({ id: 'real', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });
});

describe('DeviceIdManager — freshDeviceState', () => {
  it('clear + freshDeviceState: the sync-init state is the fresh URL identity (honoured EVEN under clearStoredID)', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus, clearStoredID: true,
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
  });

  it('rehydrate clear-branch delivers the OLD id to onBeforeClear via its parameter (NOT by mutating live state), then persists the fresh URL state', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored', type: 'developer-supplied' }));
    const bus = createBus();
    let oldStateArg = null;
    let liveIdDuringFlush = null;
    const mgr = createDeviceIdManager({
      appKey: 'K', storage, bus, clearStoredID: true,
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    // sync-init already adopts the fresh URL state under clear
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
    await mgr.rehydrate((oldState) => {
      oldStateArg = oldState;
      // DETERMINISM CONTRACT: the live device-id state must STAY the fresh
      // identity for the whole flush — the old id rides via the PARAMETER, not
      // by mutating state. Mutating state across this async await was the
      // device_id_init_scenarios.cy.js test 59 race: a concurrent enqueue froze
      // its `t` to the old type.
      liveIdDuringFlush = mgr.current().id;
    });
    // onBeforeClear receives the OLD stored identity explicitly (flush ships under it)…
    expect(oldStateArg).toEqual({ id: 'stored', type: 'developer-supplied' });
    // …while the LIVE state never left the fresh URL identity during the flush…
    expect(liveIdDuringFlush).toBe('fromUrl');
    // …and the fresh URL state is persisted.
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
    expect(JSON.parse(await storage.get('countly:K:deviceId')))
      .toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
  });

  it('rehydrate clear-branch keeps the fresh URL state EVEN when onBeforeClear throws (guide step 4: fresh acquisition must not be lost to a flush error)', async () => {
    // The clear-flow ships the previous session under the OLD id (delivered via
    // the onBeforeClear parameter) and MUST keep the fresh identity live. The
    // live state is never mutated to the old id, so a throwing flush cannot
    // leave a stale type behind — the next request stamps the resolved
    // url-provided t=3, never the old sdk-generated t=1
    // (device_id_init_scenarios.cy.js tests 59/62, surfaced under full-suite load).
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored', type: 'sdk-generated' }));
    const bus = createBus();
    let liveIdDuringFlush = null;
    const mgr = createDeviceIdManager({
      appKey: 'K', storage, bus, clearStoredID: true,
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
    await mgr.rehydrate(() => { liveIdDuringFlush = mgr.current().id; throw new Error('flush blew up'); });
    // The live state was fresh during the (throwing) flush and remains fresh.
    expect(liveIdDuringFlush).toBe('fromUrl');
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
    expect(JSON.parse(await storage.get('countly:K:deviceId')))
      .toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
  });

  it('without clear, initialDeviceState (when present) beats freshDeviceState (resolution order)', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus,
      initialDeviceState: { id: 'stored-id', type: DeviceIdType.SDK_GENERATED },
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    expect(mgr.current()).toEqual({ id: 'stored-id', type: DeviceIdType.SDK_GENERATED });
  });

  it('without clear and without initialDeviceState, freshDeviceState is the sync-init state (beats deviceId/offlineMode)', () => {
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage: memoryStorage(), bus,
      deviceId: 'config-id', offlineMode: true,
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
  });

  it('rehydrate non-clear path with freshDeviceState: a stored value still WINS on rehydrate (freshDeviceState is sync-init only, NOT a stored-wins override)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'stored-real', type: 'developer-supplied' }));
    const bus = createBus();
    const mgr = createDeviceIdManager({
      appKey: 'K', storage, bus,
      freshDeviceState: { id: 'fromUrl', type: DeviceIdType.URL_PROVIDED },
    });
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'stored-real', type: DeviceIdType.DEVELOPER_SUPPLIED });
  });
});

describe('DeviceIdType — URL_PROVIDED member', () => {
  it('exists as the 4th internal type and maps to numeric 3', () => {
    expect(DeviceIdType.URL_PROVIDED).toBe('url-provided');
    expect(DEVICE_ID_TYPE_TO_NUMERIC[DeviceIdType.URL_PROVIDED]).toBe(3);
  });
  it('safeIdType whitelists a stored url-provided type (survives rehydrate adoption)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'fromUrl', type: 'url-provided' }));
    const { mgr } = setup({ storage });
    await mgr.rehydrate();
    expect(mgr.current()).toEqual({ id: 'fromUrl', type: DeviceIdType.URL_PROVIDED });
  });
});

// Non-merge event-fold hook: a NON-merge change is a
// new identity, so the client folds the buffered event queue under the OLD id
// BEFORE the swap. The manager fires `onBeforeNonMergeChange` at exactly that
// point (while current() is still the old id); merge changes do NOT fire it.
describe('onBeforeNonMergeChange hook (non-merge event-fold)', () => {
  it('fires BEFORE the id swap on a non-merge changeDeviceID (current id still old)', () => {
    const seen = [];
    const { mgr } = setup({ deviceId: 'old', onBeforeNonMergeChange: () => seen.push(mgr.current().id) });
    mgr.changeDeviceID('new', { merge: false });
    expect(seen).toEqual(['old']);            // fired while id was still 'old'
    expect(mgr.current().id).toBe('new');
  });

  it('does NOT fire on a merge changeDeviceID (profiles linked via old_device_id)', () => {
    const seen = [];
    const { mgr } = setup({ deviceId: 'old', onBeforeNonMergeChange: () => seen.push(1) });
    mgr.changeDeviceID('new', { merge: true });
    expect(seen).toEqual([]);
  });

  it('fires on a non-merge setID (developer-supplied current id ⇒ non-merge)', () => {
    const seen = [];
    const { mgr } = setup({ deviceId: 'old', onBeforeNonMergeChange: () => seen.push(mgr.current().id) });
    mgr.setID('new');                          // current is developer-supplied → non-merge
    expect(seen).toEqual(['old']);
  });

  it('does NOT fire when the id is unchanged or invalid', () => {
    const seen = [];
    const { mgr } = setup({ deviceId: 'old', onBeforeNonMergeChange: () => seen.push(1) });
    mgr.changeDeviceID('old', { merge: false });  // same id → ignored
    mgr.changeDeviceID('', { merge: false });     // invalid → ignored
    expect(seen).toEqual([]);
  });
});
