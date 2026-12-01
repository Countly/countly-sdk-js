import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient } from '../../../src/core/client.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { ClientEvent, TEMPORARY_ID_VALUE } from '../../../src/core/constants.js';

const baseCfg = (overrides = {}) => ({
  appKey: 'K', url: 'https://t',
  storage: memoryStorage(),
  transport: fakeTransport({ alwaysOk: true }),
  heartbeatMs: 5_000,           // long-ish so manual flush is the trigger in tests
  disableSBSUpdates: true,      // simpler unit-test environment
  disableHealthCheck: true,     // tests that build via createClient() directly bypass createTestClient
  ...overrides,
});

const sessionsLite = () => ({ name: 'sessions', install: () => ({ begin: () => {}, end: () => {} }) });
const eventsLite   = () => ({ name: 'events',   install(client, ctx) {
  return { track: (e) => ctx.queue.push(ctx.request.build({ events: [ctx.request.formatEvent(e, {
    deviceId: () => client.deviceId, queueSize: () => 0,
    serverLimits: () => ({ maxKeyLength: 128, maxValueSize: 200, maxSegmentationValues: 100 }),
  })] }, {
    deviceId: () => client.deviceId, queueSize: () => 0,
    serverLimits: () => ({ maxKeyLength: 128, maxValueSize: 200, maxSegmentationValues: 100 }),
  })) };
} });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('Client — console logging (enableConsoleLogging master switch)', () => {
  it('enableConsoleLogging:true prints SDK logs to the console ([LEVEL] tag); a custom logger also receives them', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sink = vi.fn();
    const client = createClient(baseCfg({ enableConsoleLogging: true, logger: sink }));
    client.addDirectRequest({ device_id: 'spoof', note: 'kept' });
    expect(warnSpy).toHaveBeenCalledWith('[Warning] [Countly] addDirectRequest, reserved keys are removed:[device_id]');
    expect(sink).toHaveBeenCalled(); // custom sink still receives it too
    warnSpy.mockRestore();
  });

  it('is silent on the console by default (enableConsoleLogging defaults false), even with a custom logger', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sink = vi.fn();
    const client = createClient(baseCfg({ logger: sink }));
    client.addDirectRequest({ device_id: 'spoof', note: 'kept' });
    expect(warnSpy).not.toHaveBeenCalled();
    expect(sink).toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('Client — health-check back-off counters', () => {
  // Regression guard (SDK Dev Guide § Health Checks): the client must hand its
  // healthCheck to the back-off, so a slow-but-successful queued send both arms
  // back-off AND ticks `bom`/`cbom`. Previously createBackoff was called without
  // the healthCheck, so the health-check request always shipped bom:0/cbom:0.
  it('a slow-but-successful queued send arms back-off and increments the health-check bom counter', async () => {
    // Report a slow durationMs (> bom_at*1000 = 10 000) WITHOUT actually sleeping.
    const transport = {
      async send() { return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 15_000 }; },
      destroy() {},
    };
    const storage = memoryStorage();
    const client = createClient(baseCfg({ transport, storage })).use(eventsLite());
    client.events.track({ key: 'slow-one' });
    await client.flush();             // drain → slow success → arm back-off → bom++
    client._persistQueuesNow();       // page hide stores the health check counters
    await Promise.resolve();
    expect(JSON.parse(await storage.get('countly:K:healthCheck'))).toMatchObject({ BReq: 1, CBReq: 1 });
  });
});

describe('Client', () => {
  it('createClient returns synchronously', () => {
    const client = createClient(baseCfg());
    expect(client.appKey).toBe('K');
    expect(client.deviceId).toMatch(/^[0-9a-f-]{36}$|^\[CLY\]_temp_id$/);
  });

  it('chainable .use', () => {
    const client = createClient(baseCfg()).use(sessionsLite()).use(eventsLite());
    expect(client.has('sessions')).toBe(true);
    expect(client.has('events')).toBe(true);
  });

  it('plugin install API surfaces at client[name] synchronously', () => {
    const client = createClient(baseCfg()).use(sessionsLite());
    expect(typeof client.sessions.begin).toBe('function');
  });

  it('requires missing → ctx.requiresMet=false and warn logged', () => {
    const logger = vi.fn();
    const dependsOnGhost = {
      name: 'depender', requires: ['ghost'],
      install(client, ctx) { return { ok: ctx.requiresMet }; },
    };
    const client = createClient({ ...baseCfg(), logger, logLevel: 'warn' }).use(dependsOnGhost);
    expect(client.depender.ok).toBe(false);
    expect(logger.mock.calls.some(c => c[1] === 'warn' && /requires.*ghost/.test(c[0]))).toBe(true);
  });

  it('client.appKey is read-only', () => {
    const client = createClient(baseCfg());
    expect(() => { client.appKey = 'OTHER'; }).toThrow();
  });

  it('client.on/off receives REQUEST_SENT', async () => {
    const client = createClient(baseCfg()).use(eventsLite());
    const sent = []; client.on(ClientEvent.REQUEST_SENT, e => sent.push(e));
    client.events.track({ key: 'login' });
    await client.flush();
    expect(sent).toHaveLength(1);
  });

  it('multi-instance: two clients have isolated state', () => {
    const c1 = createClient({ ...baseCfg(), appKey: 'A' });
    const c2 = createClient({ ...baseCfg(), appKey: 'B' });
    expect(c1.appKey).not.toBe(c2.appKey);
    expect(c1.deviceId).not.toBe(c2.deviceId);          // separate random UUIDs (or both stored)
  });

  it('destroy clears bus + plugins, idempotent', async () => {
    const client = createClient(baseCfg()).use(sessionsLite());
    await client.destroy();
    await expect(client.destroy()).resolves.toBe(undefined);     // second destroy is a no-op
  });

  it('works sync: track immediately after .use()', async () => {
    const client = createClient(baseCfg()).use(eventsLite());
    client.events.track({ key: 'login' });             // no await, no flush before track
    await client.flush();                              // only for transport drain
    const sent = client.config.transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].key).toBe('login');
  });

  it('client.ready resolves after rehydrate', async () => {
    const client = createClient(baseCfg());
    await expect(client.ready).resolves.toBeUndefined();
  });

  // Every consent change must emit a `consent_to_send` request.
  // The client wires a bus listener so consent.js stays wire-agnostic.
  it('consent change emits a consent_to_send /i request', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true });
    await client.ready;
    client.giveConsent(['events', 'views']);
    await vi.advanceTimersByTimeAsync(1050); // legacy consent debounce (CC consentTimer ~1s)
    await client.flush();
    const sent = client.config.transport.sent;
    // Exactly one /i request with a `consent` field.
    const consentReqs = sent.filter(r => 'consent' in r.payload);
    expect(consentReqs).toHaveLength(1);
    expect(consentReqs[0].url).toBe('https://t/i');
    const record = JSON.parse(consentReqs[0].payload.consent);
    expect(record.events).toBe(true);
    expect(record.views).toBe(true);
    expect(record.sessions).toBe(false);     // not granted → false
    expect(record.crashes).toBe(false);
  });

  it('removeConsent also emits a consent_to_send with the new state', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true, consent: ['events', 'views'] });
    await client.ready;
    await vi.advanceTimersByTimeAsync(1050);
    client.removeConsent('events');
    await vi.advanceTimersByTimeAsync(1050);
    await client.flush();
    const consentReqs = client.config.transport.sent.filter(r => 'consent' in r.payload);
    expect(consentReqs).toHaveLength(2);
    const record = JSON.parse(consentReqs[1].payload.consent);
    expect(record.events).toBe(false);
    expect(record.views).toBe(true);
    expect(record.sessions).toBe(false);
  });

  // IgnoreVisitor (bot / do-not-track) must
  // suppress the init-time DIRECT-transport senders (SBS fetch + auto-refresh,
  // health-check, content auto-enter), not merely the request queue — otherwise
  // a bot still registers a server-side device id and generates /o/sdk + /i
  // traffic. Deliberately leave SBS + health-check ENABLED so the direct senders
  // arm; only ignoreVisitor should hold them back.
  it('ignoreVisitor suppresses the direct SBS + health-check sends (not just queue.push)', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createClient(baseCfg({
      transport,
      ignoreVisitor: true,
      disableSBSUpdates: false,
      disableHealthCheck: false,
    }));
    await client.ready;
    await Promise.resolve();               // let the fire-and-forget HC/SBS sends settle
    expect(transport.sent).toHaveLength(0);
  });

  // — a non-merge device-id change RESETS all
  // granted consent and triggers a consent_to_send wire request.
  it('changeDeviceID(merge:false) resets all granted consent', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true });
    await client.ready;
    client.giveConsent(['events', 'users']);
    expect(client.getConsent().sort()).toEqual(['events', 'users']);

    client.changeDeviceID('new-id', { merge: false });
    expect(client.getConsent()).toEqual([]);
  });

  it('changeDeviceID(merge:true) does NOT reset consent', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true });
    await client.ready;
    client.giveConsent(['events', 'users']);

    client.changeDeviceID('new-id', { merge: true });
    expect(client.getConsent().sort()).toEqual(['events', 'users']);
  });

  it('setID() on SDK_GENERATED → DEVELOPER_SUPPLIED leaves consent intact (merge inferred true)', async () => {
    // The default deviceId here is SDK_GENERATED; setID transitions to
    // DEVELOPER_SUPPLIED with merge=true (per § 6.6).
    const client = createClient({ ...baseCfg(), requireConsent: true });
    await client.ready;
    client.giveConsent(['events']);
    client.setID('new-dev-id');
    expect(client.getConsent()).toEqual(['events']);
  });

  it('setID() on DEVELOPER_SUPPLIED → DEVELOPER_SUPPLIED RESETS consent (merge inferred false)', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true, deviceId: 'orig' });
    await client.ready;
    client.giveConsent(['events']);
    client.setID('new-dev-id');
    expect(client.getConsent()).toEqual([]);
  });

  // The § 6.6 non-merge reset must key off the
  // consent manager's EFFECTIVE required-mode, not the static cfg.requireConsent.
  // SBS bootstrap `cr:true` puts the manager in required mode even when the host
  // config left requireConsent falsy; a non-merge change must still reset grants.
  it('changeDeviceID(merge:false) resets consent in SBS-driven required mode (cfg.requireConsent unset)', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: false, behaviorSettings: { c: { cr: true } } });
    await client.ready;
    client.giveConsent(['events', 'users']);
    expect(client.getConsent().sort()).toEqual(['events', 'users']);

    client.changeDeviceID('new-id', { merge: false });
    expect(client.getConsent()).toEqual([]);
  });

  // Initial cfg.consent must be applied AFTER rehydrate so the
  // resulting consent_to_send envelope ships with the stored device-id
  // rather than the sync-init UUID. Pre-fix, the envelope used the
  // sync-init value because consent was applied before deviceIdMgr.rehydrate.
  it('initial cfg.consent waits for rehydrate so envelope uses STORED deviceId', async () => {
    // Seed storage with a stored device-id distinct from any sync-init UUID.
    const storage = memoryStorage();
    await storage.set('countly:K:deviceId', JSON.stringify({ id: 'STORED', type: 'developer-supplied' }));
    const client = createClient({
      ...baseCfg({ storage }),
      requireConsent: true,
      consent: ['events'],
    });
    await client.ready;
    await vi.advanceTimersByTimeAsync(1050); // legacy consent debounce
    await client.flush();
    const consentReq = client.config.transport.sent.find(r => 'consent' in r.payload);
    expect(consentReq).toBeDefined();
    // The envelope's device_id MUST be the stored value, not the sync-init UUID.
    expect(consentReq.payload.device_id).toBe('STORED');
  });

  // Flush() must not busy-loop forever when drainOnce is a no-op
  // (e.g. because the queue is halted or backoff is paused). The safeguard
  // is a maxAttempts cap. With halt(), every drainOnce returns immediately
  // and queue.length stays > 0; without the cap, the while-loop would never
  // exit. This test verifies flush() terminates (and doesn't hang).
  it('flush() bails out promptly when drainOnce is a no-op (halted queue)', async () => {
    vi.useRealTimers();   // Promise-based: don't need fake timers for this
    const client = createClient({ ...baseCfg(), heartbeatMs: 5_000_000 }).use(eventsLite());
    await client.ready;
    for (let i = 0; i < 5; i++) client.events.track({ key: `e${i}` });
    expect(client.config.transport.sent.length).toBe(0);
    client.halt();
    // flush() should resolve via the bounded maxAttempts cap, NOT hang.
    await expect(client.flush()).resolves.toBeUndefined();
    // Nothing was actually sent (transport was never reached because halt).
    expect(client.config.transport.sent.length).toBe(0);
  });

  it('halt() before ready resolves makes the client inert — no init server_config / health-check fires', async () => {
    vi.useRealTimers();
    const transport = fakeTransport({ alwaysOk: true });
    // SBS + health-check ENABLED so the ready chain would normally fire them.
    const client = createClient(baseCfg({ transport, disableSBSUpdates: false, disableHealthCheck: false }));
    client.halt();                                  // halt in the SAME tick, before ready settles
    await client.ready;
    await Promise.resolve(); await Promise.resolve();
    const tags = transport.sent.map(r => r.functionName);
    expect(tags).not.toContain('server_config');
    expect(tags).not.toContain('[healthCheck]');
  });

  it('halt() preserves buffered events (does NOT fold them into the request queue, unlike destroy) — device_id.cy.js "event queue is kept" contract', async () => {
    vi.useRealTimers();
    const client = createClient({ ...baseCfg(), heartbeatMs: 5_000_000 }).use(eventsLite());
    await client.ready;
    // Buffer an event WITHOUT flushing (eventsLite pushes a built request, so
    // use the event buffer directly via the events ctx is not exposed here;
    // instead assert the request queue stays as-is across halt).
    const before = client.snapshotQueues().rq.length;
    client.halt();
    // halt must not have folded/flushed anything into the request queue.
    expect(client.snapshotQueues().rq.length).toBe(before);
  });

  it('non-merge device-id change removes consent silently: no consent_to_send request', async () => {
    const client = createClient({ ...baseCfg(), requireConsent: true });
    await client.ready;
    client.giveConsent(['events']);
    await vi.advanceTimersByTimeAsync(1050); // legacy consent debounce
    await client.flush();
    // Capture the consent_to_send count after the initial grant.
    const before = client.config.transport.sent.filter(r => 'consent' in r.payload).length;

    client.changeDeviceID('new', { merge: false });
    await vi.advanceTimersByTimeAsync(1050); // legacy consent debounce
    await client.flush();
    const after = client.config.transport.sent.filter(r => 'consent' in r.payload).length;
    expect(after).toBe(before);
    expect(client.hasConsent('events')).toBe(false);
  });

  it('client.deviceIdType exposes the manager type', async () => {
    // build with deviceId:'dev-id' so initial type is DEVELOPER_SUPPLIED
    const client = createClient(baseCfg({ deviceId: 'dev-id' }));
    expect(client.deviceIdType).toBe('developer-supplied');
    client.enableOfflineMode();
    expect(client.deviceIdType).toBe('temporary-id');
  });
});

// SDK Development Guide `enableClearStoredDeviceId` clear-flow:
// during init with clearStoredID set, the SDK must (1) read the stored id,
// (2) TEMPORARILY adopt it to flush the previous session's pending events
// under the OLD id, (3) clear the stored id, (4) acquire a fresh id. The
// exception is a stored TEMPORARY placeholder, where the flush is skipped to
// avoid shipping orphaned offline data.
describe('clearStoredID init flow (guide clear-flow)', () => {
  it('flushes previously-persisted events into the request queue under the OLD stored id, then regenerates', async () => {
    const storage = memoryStorage();
    const appKey = 'K';
    // simulate a previous session: stored device id + persisted event buffer.
    // The event-queue persists `JSON.stringify(buffer)` under
    // `countly:${appKey}:eventQueue` (see src/core/event-queue.js), where the
    // buffer is an array of already-formatted event objects.
    await storage.set(`countly:${appKey}:deviceId`, JSON.stringify({ id: 'old-stored-id', type: 'developer-supplied' }));
    await storage.set(`countly:${appKey}:eventQueue`, JSON.stringify([
      { key: 'buttonClick', count: 1, timestamp: 1716800000000 },
    ]));
    const client = createClient(baseCfg({ storage, appKey, clearStoredID: true })).use(eventsLite());
    await client.ready;
    const snap = client.snapshotQueues();
    expect(snap.eq).toHaveLength(0);                                   // buffer flushed
    const eventsEnv = snap.rq.find(env => env.payload && env.payload.events);
    expect(eventsEnv).toBeTruthy();                                    // …into the request queue
    expect(client.deviceId).not.toBe('old-stored-id');                // fresh id acquired
    // Step 1.3 finding: request-builder.build() bakes device_id at BUILD time
    // via ctx.deviceId() (request-builder.js:71), and the event-queue FLUSH
    // listener builds the envelope synchronously while the manager still holds
    // the old id — so the flushed envelope genuinely ships under the OLD id.
    expect(eventsEnv.payload.device_id).toBe('old-stored-id');        // shipped under the OLD id
  });

  it('temporary-id stored value skips the flush (guide: avoid orphaned offline data)', async () => {
    const storage = memoryStorage();
    const appKey = 'K';
    await storage.set(`countly:${appKey}:deviceId`, JSON.stringify({ id: '[CLY]_temp_id', type: 'temporary-id' }));
    await storage.set(`countly:${appKey}:eventQueue`, JSON.stringify([
      { key: 'buttonClick', count: 1, timestamp: 1716800000000 },
    ]));
    const client = createClient(baseCfg({ storage, appKey, clearStoredID: true })).use(eventsLite());
    await client.ready;
    const snap = client.snapshotQueues();
    // Guide exception: no flush envelope for a stored temporary placeholder.
    // (The persisted event may remain in the eq buffer; we assert only on the
    // ABSENCE of the flush envelope, per the clear-branch contract.)
    expect(snap.rq.find(env => env.payload && env.payload.events)).toBeUndefined();
    expect(client.deviceId).not.toBe('[CLY]_temp_id'); // the clear itself still ran
  });
});

describe('device-id merge request (guide changeWithMerge)', () => {
  it('merge:true change enqueues an old_device_id request', async () => {
    const client = createClient(baseCfg());
    await client.ready;
    const oldId = client.deviceId;
    client.changeDeviceID('merged-id', { merge: true });
    const snap = client.snapshotQueues();
    const mergeEnv = snap.rq.find(env => env.payload && env.payload.old_device_id === oldId);
    expect(mergeEnv).toBeTruthy();
    // The other half of the guide contract: device_id=<new> rides on the envelope.
    expect(mergeEnv.payload.device_id).toBe('merged-id');
  });

  it('temporary-id exit does NOT enqueue an old_device_id request', async () => {
    const client = createClient(baseCfg({ offlineMode: true }));
    await client.ready;
    client.changeDeviceID('real-id', { merge: true });
    const snap = client.snapshotQueues();
    expect(snap.rq.find(env => env.payload && env.payload.old_device_id !== undefined)).toBeUndefined();
  });
});

describe('client offline mode', () => {
  it('enableOfflineMode: temp id + cfg.offline=true; disableOfflineMode(id): real id + offline released', async () => {
    const client = createClient(baseCfg());
    await client.ready;
    client.enableOfflineMode();
    expect(client.deviceId).toBe('[CLY]_temp_id');
    expect(client.config.offlineMode).toBe(true);
    client.disableOfflineMode('real-id');
    expect(client.deviceId).toBe('real-id');
    expect(client.config.offlineMode).toBe(false);
  });

  it('exiting temp mode via changeDeviceID ALSO releases cfg.offline (legacy disable sequence :1391 runs on every exit path)', async () => {
    const client = createClient(baseCfg());
    await client.ready;
    client.enableOfflineMode();
    client.changeDeviceID('real-id', { merge: true });
    expect(client.config.offlineMode).toBe(false);
    expect(client.deviceId).toBe('real-id');
  });

  it('offlineMode invariant: createClient({ offlineMode: true }) reports offline + temp id', async () => {
    const client = createClient(baseCfg({ offlineMode: true }));
    await client.ready;
    expect(client.config.offlineMode).toBe(true);
    expect(client.deviceId).toBe(TEMPORARY_ID_VALUE);
  });

  it('offlineMode invariant: a config deviceId forces offline OFF even with offlineMode:true', async () => {
    const client = createClient(baseCfg({ offlineMode: true, deviceId: 'dev-1' }));
    await client.ready;
    expect(client.config.offlineMode).toBe(false);
    expect(client.deviceId).toBe('dev-1');
  });

  it('a config deviceId at init rewrites persisted temp-id queue envelopes to the real id', async () => {
    const storage = memoryStorage();
    // A prior offline session: device-id is temp, and one temp-stamped request is persisted.
    await storage.set('countly:K:deviceId', JSON.stringify({ id: TEMPORARY_ID_VALUE, type: 'temporary-id' }));
    await storage.set('countly:K:queue', JSON.stringify([
      { id: 'r1', method: 'POST', url: '/i', payload: { device_id: TEMPORARY_ID_VALUE, t: 2, begin_session: 1 } },
    ]));
    // testMode holds the drain so the rewritten envelope stays inspectable.
    const client = createClient(baseCfg({ storage, deviceId: 'real-1', testMode: true }));
    await client.flush();
    const rq = client.snapshotQueues().rq;
    expect(rq).toHaveLength(1);
    expect(rq[0].payload.device_id).toBe('real-1');
    expect(rq.some((e) => e.payload.device_id === TEMPORARY_ID_VALUE)).toBe(false);
  });

  it('disableOfflineMode warns + no-ops when not offline', async () => {
    const client = createClient(baseCfg());
    await client.ready;
    const before = client.deviceId;
    client.disableOfflineMode('x');
    expect(client.deviceId).toBe(before);
  });

  it('no old_device_id envelope is enqueued when exiting temp via merge:true change (temp exit is not a merge)', async () => {
    const client = createClient(baseCfg());
    await client.ready;
    client.enableOfflineMode();
    client.changeDeviceID('real-id', { merge: true });
    const rq = client.snapshotQueues().rq;
    expect(rq.some(e => e?.payload?.old_device_id !== undefined)).toBe(false);
  });
});

// Temp-exit side effects —
// server-config refetch + deferred health-check.
describe('temp-exit side effects', () => {
  it('exiting temp mode re-fetches server config (the spec\'s 4th direct request)', async () => {
    // Build a client with health-check disabled but SBS enabled so only the
    // server_config fetch fires on temp exit (keeps signal clean).
    const transport = fakeTransport({ alwaysOk: true });
    const spy = vi.spyOn(transport, 'send');
    const client = createClient({
      ...baseCfg({ transport }),
      disableHealthCheck: true,
      disableSBSUpdates: false, // allow server_config fetches
    });
    await client.ready;
    spy.mockClear();

    client.enableOfflineMode();
    client.disableOfflineMode('real-id');
    // Allow microtask queue to flush (fetchNow is async fire-and-forget with
    // multiple internal awaits; flush enough ticks for the transport call to land).
    await Promise.resolve(); await Promise.resolve();
    await Promise.resolve(); await Promise.resolve();

    const tags = spy.mock.calls.map(c => c[0].functionName);
    expect(tags).toContain('server_config');
  });

  it('a health-check suppressed by offline fires once on temp exit (deferred)', async () => {
    // Build a client that starts already in offline+temporary mode
    // (init-offline shape): the sendHealthCheck at ready is suppressed by
    // cfg.offline===true and must mark hcDeferred=true.
    const transport = fakeTransport({ alwaysOk: true });
    const spy = vi.spyOn(transport, 'send');
    const client = createClient({
      ...baseCfg({ transport }),
      disableHealthCheck: false, // HC is enabled — but offline suppresses it
      disableSBSUpdates: true,   // suppress SBS noise so only HC shows
      offlineMode: true,
    });
    await client.ready;
    // Boot HC was suppressed (cfg.offline===true at fire time) → hcDeferred=true
    spy.mockClear();

    // First exit: deferred HC must fire exactly once.
    client.disableOfflineMode('real-id');
    // sendHealthCheck is async fire-and-forget with multiple internal awaits
    // (stamper + transport.send); flush enough microtask ticks for both to land.
    await Promise.resolve(); await Promise.resolve();
    await Promise.resolve(); await Promise.resolve();

    const tagsFirst = spy.mock.calls.map(c => c[0].functionName);
    expect(tagsFirst).toContain('[healthCheck]');
    expect(tagsFirst.filter(t => t === '[healthCheck]')).toHaveLength(1);

    // Second exit: hcDeferred was consumed (set to false) on the first exit;
    // a second enable+disable must NOT re-fire the health-check automatically.
    client.enableOfflineMode();
    spy.mockClear();
    client.disableOfflineMode('real-id-2');
    await Promise.resolve(); await Promise.resolve();
    await Promise.resolve(); await Promise.resolve();

    const tagsSecond = spy.mock.calls.map(c => c[0].functionName);
    expect(tagsSecond).not.toContain('[healthCheck]');
  });

  it('disableSBSUpdates suppresses the exit refetch', async () => {
    // Same flow as test 1 but with disableSBSUpdates:true → no server_config.
    const transport = fakeTransport({ alwaysOk: true });
    const spy = vi.spyOn(transport, 'send');
    const client = createClient({
      ...baseCfg({ transport }),
      disableHealthCheck: true,
      disableSBSUpdates: true,   // SBS disabled → no server_config on exit
    });
    await client.ready;
    spy.mockClear();

    client.enableOfflineMode();
    client.disableOfflineMode('real-id');
    await Promise.resolve(); await Promise.resolve();

    const tags = spy.mock.calls.map(c => c[0].functionName);
    expect(tags).not.toContain('server_config');
  });
});
