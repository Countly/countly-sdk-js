import { describe, it, expect, vi } from 'vitest';
import { createBehaviorSettings } from '../../../src/core/behavior-settings.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { BusEvent } from '../../../src/core/constants.js';

const setup = (overrides = {}) => {
  const storage = overrides.storage ?? memoryStorage();
  const transport = overrides.transport ?? fakeTransport({ responses: [] });
  const bus = overrides.bus ?? createBus();
  const sbs = createBehaviorSettings({
    appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
    deviceId: () => 'dev-1', storage, transport, bus,
    bootstrap: undefined, disabled: false,
    ...overrides,
  });
  return { sbs, storage, transport, bus };
};

describe('BehaviorSettings — layering', () => {
  it('falls back to defaults when nothing set', () => {
    const { sbs } = setup();
    expect(sbs.get('rqs')).toBe(1000);
    expect(sbs.get('eqs')).toBe(100);
    expect(sbs.get('networking')).toBe(true);
    expect(sbs.get('tracking')).toBe(true);
  });

  it('bootstrap overrides defaults', () => {
    const { sbs } = setup({ bootstrap: { c: { rqs: 500, networking: false } } });
    expect(sbs.get('rqs')).toBe(500);
    expect(sbs.get('networking')).toBe(false);
  });

  it('storage cache overrides bootstrap (after rehydrate)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:sbs', JSON.stringify({ fetchedAt: Date.now(), rawResponse: { c: { rqs: 250 } } }));
    const { sbs } = setup({ storage, bootstrap: { c: { rqs: 500 } } });
    expect(sbs.get('rqs')).toBe(500);                                  // bootstrap only, sync
    await sbs.rehydrate();
    expect(sbs.get('rqs')).toBe(250);                                  // storage cache wins after rehydrate
  });
});

describe('BehaviorSettings — fetch lifecycle', () => {
  it('skips fetch when disabled', async () => {
    const transport = fakeTransport({});
    const { sbs } = setup({ transport, disabled: true });
    await sbs.fetchNow();
    expect(transport.sent).toHaveLength(0);
  });

  it('skips fetch when device id is temporary', async () => {
    const transport = fakeTransport({});
    const { sbs } = setup({ transport, deviceId: () => '[CLY]_temp_id' });
    await sbs.fetchNow();
    expect(transport.sent).toHaveLength(0);
  });

  it('fetches /o/sdk?method=sc and applies response', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { rqs: 333 } } }] });
    const bus = createBus();
    const changes = []; bus.on(BusEvent.SBS_CHANGED, e => changes.push(e));
    const { sbs } = setup({ transport, bus });
    await sbs.fetchNow();
    expect(transport.sent[0].url).toContain('/o/sdk');
    expect(transport.sent[0].payload).toMatchObject({ method: 'sc' });
    expect(sbs.get('rqs')).toBe(333);
    expect(changes[0].changed.rqs).toBe(333);
  });

  it('stamps numeric t on the server_config fetch params', async () => {
    // Legacy #getAndSetServerConfig stamps both device_id AND t on the sc fetch.
    // The cypress spec iterates the captured server_config entry
    // and asserts its t (device_id_init_scenarios.cy.js:126/129).
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const { sbs } = setup({ transport, deviceIdTypeNumeric: () => 1 });
    await sbs.fetchNow();
    expect(transport.sent[0].payload.device_id).toBe('dev-1');
    expect(transport.sent[0].payload.t).toBe(1);
  });

  it('omits t when no deviceIdTypeNumeric getter is supplied (non-client callers unaffected)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    const { sbs } = setup({ transport });   // setup() supplies no deviceIdTypeNumeric
    await sbs.fetchNow();
    expect(transport.sent[0].payload.t).toBeUndefined();
  });

  it('temp gate still suppresses the fetch even with a type getter present', async () => {
    const transport = fakeTransport({});
    const { sbs } = setup({ transport, deviceId: () => '[CLY]_temp_id', deviceIdTypeNumeric: () => 2 });
    await sbs.fetchNow();
    expect(transport.sent).toHaveLength(0);
  });

  it('defers the fetch while offlineMode is on (sends nothing), then fires after exit', async () => {
    // deviceId is REAL so the temp gate does NOT fire — this isolates the
    // explicit offline gate.
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: {} } }] });
    let offline = true;
    const { sbs } = setup({ transport, deviceId: () => 'real-id', offlineMode: () => offline });
    const res = await sbs.fetchNow();
    expect(transport.sent).toHaveLength(0);          // offline → held
    expect(res).toMatchObject({ deferred: true });

    offline = false;                                 // exit offline → fetch goes out
    await sbs.fetchNow();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].functionName).toBe('server_config');
  });

  it('persists fetched response to storage', async () => {
    const storage = memoryStorage();
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { rqs: 333 } } }] });
    const { sbs } = setup({ storage, transport });
    await sbs.fetchNow();
    const cached = JSON.parse(await storage.get('countly:K:sbs'));
    expect(cached.rawResponse.c.rqs).toBe(333);
  });

  it('on fetch failure, existing cache stays in effect; emits SBS_FETCH_FAILED', async () => {
    const transport = fakeTransport({ responses: [{ status: 500, body: { result: 'Error' } }] });
    const bus = createBus();
    const fails = []; bus.on(BusEvent.SBS_FETCH_FAILED, e => fails.push(e));
    const { sbs } = setup({ transport, bus, bootstrap: { c: { rqs: 500 } } });
    await sbs.fetchNow();
    expect(sbs.get('rqs')).toBe(500);
    expect(fails).toHaveLength(1);
  });
});

describe('BehaviorSettings — periodic refresh (§ 8.9)', () => {
  it('startAutoRefresh schedules periodic fetchNow at scui hours', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000));
    const transport = fakeTransport({ responses: [
      { status: 200, body: { v: 2, t: 1, c: { scui: 4 } } },     // first fetch
      { status: 200, body: { v: 2, t: 1, c: { scui: 4 } } },     // 4h later
    ] });
    const { sbs } = setup({ transport });
    await sbs.fetchNow();                                   // 1st call
    sbs.startAutoRefresh();
    await vi.advanceTimersByTimeAsync(4 * 60 * 60 * 1000 + 100);  // advance 4h
    expect(transport.sent.length).toBe(2);                  // 2nd fetch fired
    sbs.stopAutoRefresh();
    vi.useRealTimers();
  });
});

describe('BehaviorSettings — rehydrate edge cases', () => {
  it('rehydrate: no-op when storage empty', async () => {
    const { sbs } = setup();
    await sbs.rehydrate();
    expect(sbs.get('rqs')).toBe(1000);                                  // still defaults
  });

  it('rehydrate: silently ignores corrupt JSON', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:sbs', 'not-json{');
    const { sbs } = setup({ storage });
    await sbs.rehydrate();
    expect(sbs.get('rqs')).toBe(1000);
  });

  it('applyToEffective rejects a non-plain-object `c` (e.g. Array)', () => {
    // A malformed/malicious response with `c: ['x','y']` would otherwise
    // pollute effective settings with numeric keys ({'0':'x','1':'y'}).
    // We expect such input to be ignored entirely — effective stays on
    // defaults.
    const { sbs } = setup({ bootstrap: { c: ['x', 'y'] } });
    // numeric keys must NOT appear on the snapshot
    const snap = sbs.snapshot();
    expect(snap['0']).toBeUndefined();
    expect(snap['1']).toBeUndefined();
    expect(snap.rqs).toBe(1000);                                          // defaults preserved
  });
});

describe('BehaviorSettings — content-zone defaults', () => {
  it('defaults ecz=false, rcz=true and czi=30', () => {
    const { sbs } = setup();
    expect(sbs.get('ecz')).toBe(false);
    expect(sbs.get('rcz')).toBe(true);
    expect(sbs.get('czi')).toBe(30);
  });
  it('ignores a czi below 15 instead of raising it', () => {
    const { sbs } = setup({ bootstrap: { c: { czi: 10 } } });
    expect(sbs.get('czi')).toBe(30);
  });
});
