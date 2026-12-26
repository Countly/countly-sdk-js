import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequestQueue } from '../../../src/core/request-queue.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { createBackoff } from '../../../src/core/backoff.js';
import { createLogger } from '../../../src/core/logger.js';
import { BusEvent, DEFAULT_CONFIG, TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC } from '../../../src/core/constants.js';

const setup = (cfgOverrides = {}, transportOpts = {}) => {
  const storage = memoryStorage();
  const transport = fakeTransport(transportOpts);
  const bus = createBus();
  const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
  const cfg = { appKey: 'K', maxQueueSize: 1000, maxRequestAgeHours: undefined, ...cfgOverrides };
  const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
  const queue = createRequestQueue({
    cfg, storage, transport, bus, logger, backoff,
    stamp: async (env) => ({ ...env.payload, app_key: cfg.appKey }),
    validator: () => true,                       // accept all in basic tests; specific tests override
  });
  return { storage, transport, bus, queue, cfg };
};

const env = (id, payload = {}) => ({ id, url: '/i', method: 'POST', payload, enqueuedAt: Date.now(), validator: 'strict' });

// Mirror of request-queue.js PERSIST_DEBOUNCE_MS so the flaky-78 repros can
// advance fake timers past the debounce window.
const PERSIST_DEBOUNCE_MS_TEST = 100;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('RequestQueue', () => {
  it('push adds to in-memory queue and emits REQUEST_ENQUEUED', () => {
    const { queue, bus } = setup();
    const seen = []; bus.on(BusEvent.REQUEST_ENQUEUED, e => seen.push(e));
    queue.push(env(1));
    expect(queue.length()).toBe(1);
    expect(seen).toHaveLength(1);
  });

  it('drops a request that ended because the page was left, and does not store the one on its way for the next page', async () => {
    let end;
    const { queue, storage, transport } = setup();
    transport.send = vi.fn(() => new Promise((resolve) => { end = resolve; }));
    queue.push(env(1)); queue.push(env(2));
    queue.drainOnce();
    await vi.advanceTimersByTimeAsync(0);
    await queue.leave();
    expect(JSON.parse(await storage.get('countly:K:queue')).map((e) => e.id), 'stored for the next page').toEqual([2]);
    end({ ok: false, status: 0, body: '', durationMs: 1, error: new TypeError('Failed to fetch'), pageLeft: true });
    await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS_TEST);
    expect(queue.snapshot().map((e) => e.id)).toEqual([2]);
    expect(queue.isFailCooldown(), 'no failure of the server').toBe(false);
  });

  // The debounced persist must attach a rejection
  // handler so a rejecting storage.set (a full quota, a failing custom adapter) can
  // never surface as an unhandled rejection. Mirrors the
  // guard event-queue.js already has on the identical write.
  it('debounced persist attaches a rejection handler to a rejecting storage.set', async () => {
    const { queue, storage } = setup();
    let subscribed = false;
    // A thenable that records whether the caller adopted it (Promise.resolve/.then/.catch).
    storage.set = vi.fn(() => ({
      then(onF, onR) { subscribed = true; return Promise.resolve().then(() => onR && onR(new Error('EROFS'))); },
    }));

    queue.push(env(1));
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS_TEST);
    await Promise.resolve();

    expect(storage.set).toHaveBeenCalled();
    expect(subscribed).toBe(true); // bug: return value discarded → never subscribed
  });

  it('drain on tick sends head, removes on validator-success, emits REQUEST_SENT', async () => {
    const { queue, transport, bus } = setup({}, { alwaysOk: true });
    const sent = []; bus.on(BusEvent.REQUEST_SENT, e => sent.push(e));
    queue.push(env(1, { events: [{ key: 'e' }] }));
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);
    expect(queue.length()).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('drain retains envelope on validator-fail and increments runtime attempts', async () => {
    const { queue, bus } = setup({}, { responses: [{ status: 500, body: { result: 'Error' } }] });
    const failed = []; bus.on(BusEvent.REQUEST_FAILED, e => failed.push(e));
    queue.push(env(1));
    await queue.drainOnce();
    expect(queue.length()).toBe(1);
    expect(failed[0].attempts).toBe(1);
    expect(failed[0].retryable).toBe(true);
  });

  it('keeps exactly maxQueueSize requests, dropping the oldest', () => {
    const { queue } = setup({ maxQueueSize: 3 });
    for (let i = 1; i <= 5; i++) queue.push(env(i));
    expect(queue.length()).toBe(3);
    expect(queue.peek().id).toBe(3);
  });

  it('persists to storage on push, rehydrates on next instance', async () => {
    const storage = memoryStorage();
    const transport = fakeTransport();
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
    const q1 = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    q1.push(env(1, { x: 1 }));
    q1.push(env(2, { x: 2 }));
    await q1.flushPersist();
    const q2 = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    await q2.rehydrate();
    expect(q2.length()).toBe(2);
  });

  it('age eviction drops envelopes older than maxRequestAgeHours on drain head-check', async () => {
    const { queue } = setup({ maxRequestAgeHours: 1 });
    const ancient = env(1); ancient.enqueuedAt = Date.now() - 2 * 3600 * 1000;
    queue.push(ancient);
    queue.push(env(2));
    await queue.drainOnce();
    expect(queue.length()).toBe(1);                   // ancient evicted, second one (envelope 2) might be in-flight or already sent
  });

  it('halt blocks drain; resume re-enables', async () => {
    const { queue, transport } = setup();
    queue.push(env(1));
    queue.halt();
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(0);
    queue.resume();
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);
  });

  it('rehydrate: no-op when storage empty', async () => {
    const { queue } = setup();
    await queue.rehydrate();
    expect(queue.length()).toBe(0);
  });

  it('rehydrate: silently recovers from corrupt JSON', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:queue', 'not-json{');
    const transport = fakeTransport();
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    await queue.rehydrate();
    expect(queue.length()).toBe(0);
  });

  it('rehydrate keeps an overfull persisted queue; the next new request trims it', async () => {
    const storage = memoryStorage();
    const prev = [env(1), env(2), env(3), env(4), env(5)];
    await storage.set('countly:K:queue', JSON.stringify(prev));
    const transport = fakeTransport();
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 2 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 2);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    await queue.rehydrate();
    expect(queue.length()).toBe(5);
    queue.push(env(6));
    expect(queue.length()).toBe(2);
    expect(queue.peek().id).toBe(5);
  });

  it('drainOnce concurrent calls do not double-send the head envelope', async () => {
    const { queue, transport } = setup({}, { alwaysOk: true });
    queue.push(env(1, { x: 1 }));
    const [, ] = await Promise.all([queue.drainOnce(), queue.drainOnce()]);
    expect(transport.sent).toHaveLength(1);    // ONE send, not two
    expect(queue.length()).toBe(0);
  });

  // I11 — corrupt storage entry must be removed so we don't re-parse garbage on every boot.
  it('rehydrate: removes corrupt storage entry so it does not recur', async () => {
    const storage = memoryStorage();
    await storage.set('countly:K:queue', 'not-json{');
    const transport = fakeTransport();
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    await queue.rehydrate();
    expect(queue.length()).toBe(0);
    expect(await storage.get('countly:K:queue')).toBeNull();
  });

  // I4 — DESTROY-bus listeners may push envelopes during destroy; those must
  // be persisted before storage.set returns control to the caller.
  it('destroy persists envelopes pushed by DESTROY-bus listeners', async () => {
    const { queue, bus, storage, cfg } = setup();
    bus.on(BusEvent.DESTROY, () => { queue.push(env(99, { late: true })); });
    queue.push(env(1, { early: true }));
    // Simulate client.destroy: emit DESTROY, then await requestQueue.destroy()
    bus.emit(BusEvent.DESTROY);
    await queue.destroy();
    const persisted = JSON.parse(await storage.get(`countly:${cfg.appKey}:queue`));
    expect(persisted).toHaveLength(2);
    expect(persisted.map(e => e.id)).toEqual([1, 99]);
  });

  // I5 — concurrent drainOnce callers must share the in-flight promise instead
  // of returning immediately and letting the caller busy-loop in a microtask burn.
  it('drainOnce: second caller awaits in-flight rather than returning instantly', async () => {
    const storage = memoryStorage();
    let resolveSend;
    const transport = {
      sent: [],
      async send(req) {
        this.sent.push(structuredClone(req));
        return new Promise(r => { resolveSend = () => r({ ok: true, status: 200, body: '{"result":"Success"}', durationMs: 1 }); });
      },
      destroy() {},
    };
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    queue.push(env(1));
    const p1 = queue.drainOnce();                   // claims slot, awaits transport
    // Flush microtasks so the async IIFE reaches transport.send.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(transport.sent).toHaveLength(1);
    let p2Settled = false;
    const p2 = queue.drainOnce().then(() => { p2Settled = true; });
    // Without the fix, p2 returns immediately because inFlight !== null.
    // With the fix, p2 is pending until the in-flight transport.send resolves.
    await Promise.resolve();
    await Promise.resolve();
    expect(p2Settled).toBe(false);
    resolveSend();
    await Promise.all([p1, p2]);
    expect(p2Settled).toBe(true);
    expect(transport.sent).toHaveLength(1);          // still only one send
    expect(queue.length()).toBe(0);
  });

  // FLAKY-78 — A drain that is in-flight when halt() runs must NOT re-arm the
  // persist debounce when its slow transport.send finally resolves. Otherwise a
  // dead (halted) client writes its envelopes back to the SHARED storage key
  // AFTER a later test cleared storage, and the next instance's rehydrate()
  // prepends the dead envelopes (cross-test contamination — test 78 saw 9
  // instead of 2). Repro: slow transport resolves AFTER halt + storage clear;
  // the storage key must stay clean.
  it('drainOnce: in-flight drain resolving AFTER halt does not write to storage (success path)', async () => {
    const storage = memoryStorage();
    let resolveSend;
    const transport = {
      sent: [],
      async send(req) {
        this.sent.push(structuredClone(req));
        return new Promise(r => { resolveSend = () => r({ ok: true, status: 200, body: '{"result":"Success"}', durationMs: 1 }); });
      },
      destroy() {},
    };
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    queue.push(env(1, { dead: true }));
    const drain = queue.drainOnce();                 // claims slot, awaits the slow send
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(transport.sent).toHaveLength(1);          // send is in-flight

    // Host halts the dead client and the harness clears the shared storage key
    // (simulating haltAndClearStorage between tests).
    queue.halt();
    await queue.flushPersist();
    await storage.remove('countly:K:queue');
    expect(await storage.get('countly:K:queue')).toBeNull();

    // The slow send resolves LATER (during the "next test"). Its success path
    // runs envelopes.shift() + schedulePersist — which MUST NOT re-arm a write
    // on the dead, halted queue.
    resolveSend();
    await drain;
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS_TEST + 50);
    await Promise.resolve();
    expect(await storage.get('countly:K:queue')).toBeNull();   // still clean — no resurrection
  });

  // FLAKY-78 (failure path) — same guarantee when the in-flight send fails.
  it('drainOnce: in-flight drain resolving AFTER halt does not write to storage (failure path)', async () => {
    const storage = memoryStorage();
    let resolveSend;
    const transport = {
      sent: [],
      async send(req) {
        this.sent.push(structuredClone(req));
        return new Promise(r => { resolveSend = () => r({ ok: false, status: 500, body: '{"result":"Error"}', durationMs: 1 }); });
      },
      destroy() {},
    };
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({ cfg, storage, transport, bus, logger, backoff, stamp: async e => e.payload, validator: () => true });
    queue.push(env(1, { dead: true }));
    const drain = queue.drainOnce();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    queue.halt();
    await queue.flushPersist();
    await storage.remove('countly:K:queue');
    resolveSend();
    await drain;
    vi.advanceTimersByTime(PERSIST_DEBOUNCE_MS_TEST + 50);
    await Promise.resolve();
    expect(await storage.get('countly:K:queue')).toBeNull();
  });

  // M23 — a validator that throws must not propagate; envelope should be
  // retained and marked as a failed attempt rather than wedging the queue.
  it('drainOnce: validator that throws is treated as failure (envelope retained)', async () => {
    const storage = memoryStorage();
    const transport = fakeTransport({ alwaysOk: true });
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => 1000);
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async e => e.payload,
      validator: () => { throw new Error('validator boom'); },
    });
    const failed = []; bus.on(BusEvent.REQUEST_FAILED, e => failed.push(e));
    queue.push(env(1));
    // Must not reject — the queue must catch validator exceptions.
    await expect(queue.drainOnce()).resolves.toBeUndefined();
    expect(queue.length()).toBe(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].attempts).toBe(1);
    expect(failed[0].retryable).toBe(true);
  });

  it('transport rejection retains envelope and emits REQUEST_FAILED retryable:true', async () => {
    const storage = memoryStorage();
    const transport = { send: () => Promise.reject(new Error('network down')), destroy() {} };
    const bus = createBus();
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async e => e.payload, validator: () => true,
    });
    await queue.rehydrate();
    const failed = []; bus.on(BusEvent.REQUEST_FAILED, e => failed.push(e));
    queue.push(env(1));
    await queue.drainOnce();
    expect(queue.length()).toBe(1);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ retryable: true, attempts: 1 });
    expect(failed[0].error).toBeInstanceOf(Error);
    expect(failed[0].error.message).toBe('network down');
  });

  // Bug 1 — Queued /i envelopes carry `url: '/i'` (a relative path). The drain
  // pipeline must prefix `cfg.url` so the request actually hits the configured
  // Countly server, not the page origin in a browser context.
  it('drainOnce prefixes cfg.url when envelope.url is a relative path', async () => {
    const { queue, transport } = setup({ url: 'https://api.count.ly' }, { alwaysOk: true });
    queue.push(env(1, { events: [{ key: 'login' }] }));
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].url).toBe('https://api.count.ly/i');
  });

  // changeServerUrl mutates cfg.url; the drain pipeline must re-read the live
  // value each tick so already-queued envelopes target the new server.
  it('drainOnce re-reads cfg.url on each drain so changeServerUrl re-targets queued envelopes', async () => {
    const cfg = { appKey: 'K', maxQueueSize: 1000, url: 'https://old.count.ly' };
    const storage = memoryStorage();
    const transport = fakeTransport({ alwaysOk: true });
    const bus = createBus();
    const logger = createLogger({ appKey: 'K', logLevel: 'error' });
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async e => e.payload, validator: () => true,
    });
    queue.push(env(1));
    queue.push(env(2));
    await queue.drainOnce();
    expect(transport.sent[0].url).toBe('https://old.count.ly/i');
    cfg.url = 'https://new.count.ly';
    await queue.drainOnce();
    expect(transport.sent[1].url).toBe('https://new.count.ly/i');
  });

  // Absolute URLs on the envelope (e.g. someone migrating from legacy SDK
  // payloads) must NOT get double-prefixed.
  it('drainOnce leaves already-absolute envelope URLs untouched', async () => {
    const { queue, transport } = setup({ url: 'https://api.count.ly' }, { alwaysOk: true });
    queue.push({ ...env(1), url: 'https://other.host/i' });
    await queue.drainOnce();
    expect(transport.sent[0].url).toBe('https://other.host/i');
  });

  // Bug 2 — after a failed send, drainOnce must short-circuit until
  // cfg.failTimeoutMs has elapsed, so the heartbeat doesn't re-fire every
  // ~500 ms against a failing endpoint.
  it('drainOnce arms failTimeout on failure; subsequent drains skip until elapsed', async () => {
    const { queue, transport } = setup(
      { failTimeoutMs: 60_000 },
      { responses: [{ status: 500, body: { result: 'Error' } }] },
    );
    queue.push(env(1));
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);
    expect(queue.length()).toBe(1);
    expect(queue.isFailCooldown()).toBe(true);

    // Tick the heartbeat a few times while still inside the cooldown — no
    // further transport calls should happen.
    await queue.drainOnce();
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);

    // Advance past the cooldown — drain proceeds again. The same envelope is
    // sent because we never shifted it on the original failure.
    vi.advanceTimersByTime(60_001);
    expect(queue.isFailCooldown()).toBe(false);
  });

  // Successful drain clears the cooldown so the next envelope ships immediately.
  it('drainOnce clears failTimeout on a successful send', async () => {
    const { queue, transport } = setup(
      { failTimeoutMs: 60_000 },
      { responses: [
        { status: 500, body: { result: 'Error' } },
        { status: 200, body: { result: 'Success' } },
        { status: 200, body: { result: 'Success' } },
      ] },
    );
    queue.push(env(1));
    queue.push(env(2));
    await queue.drainOnce();
    expect(queue.isFailCooldown()).toBe(true);

    // Move past the cooldown so the retry can fire.
    vi.advanceTimersByTime(60_001);
    await queue.drainOnce();                         // success on retry
    expect(queue.isFailCooldown()).toBe(false);
    expect(queue.length()).toBe(1);                  // env(1) drained, env(2) still queued

    // env(2) ships immediately — cooldown cleared.
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(3);
    expect(queue.length()).toBe(0);
  });

  // Configurable cooldown: failTimeoutMs: 0 disables the cooldown entirely
  // (legacy escape hatch — keeps behaviour identical to pre-fix queue).
  it('failTimeoutMs:0 disables the post-failure cooldown', async () => {
    const { queue } = setup(
      { failTimeoutMs: 0 },
      { responses: [{ status: 500, body: { result: 'Error' } }] },
    );
    queue.push(env(1));
    await queue.drainOnce();
    expect(queue.isFailCooldown()).toBe(false);
  });

  // Selective-rewrite contract: only
  // envelopes stamped with the temp-id placeholder are re-stamped on
  // temp-exit; pre-offline envelopes that carry a real device_id must keep
  // their original identity so server attribution is correct.
  it('rewriteDeviceId only re-stamps temp-placeholder envelopes; real-id envelopes are unchanged', () => {
    const { queue } = setup();
    // Three envelopes: real-id, temp-placeholder, no device_id at all.
    queue.push(env('A', { device_id: 'real-user-uuid', events: [{ key: 'pre-offline' }] }));
    queue.push(env('B', { device_id: TEMPORARY_ID_VALUE, events: [{ key: 'offline-event' }] }));
    queue.push(env('C', { events: [{ key: 'no-device_id' }] }));

    queue.rewriteDeviceId('new-id');

    const [a, b, c] = queue.snapshot();
    // Real-id envelope must keep its original id (pre-offline attribution).
    expect(a.payload.device_id).toBe('real-user-uuid');
    // Temp-placeholder envelope must be rewritten to the new id.
    expect(b.payload.device_id).toBe('new-id');
    // Envelope without device_id must remain untouched.
    expect(c.payload.device_id).toBeUndefined();
  });

  it('drainOnce holds the queue while the device id is temporary (guide: temp requests are queued but NOT sent)', async () => {
    let temp = true;
    const storage = memoryStorage();
    const transport = fakeTransport({ alwaysOk: true });
    const sendSpy = vi.spyOn(transport, 'send');
    const bus = createBus();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async (e) => ({ ...e.payload, app_key: cfg.appKey }),
      validator: () => true,
      isDeviceTemporary: () => temp,
    });
    queue.push(env(1, { events: [{ key: 'offline-event' }] }));
    await queue.drainOnce();
    expect(sendSpy).not.toHaveBeenCalled();
    temp = false;
    await queue.drainOnce();
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  // Device_id AND t are frozen onto the request at ENQUEUE time,
  // not re-stamped at drain. push() must freeze the enqueue-time type numeric
  // so later type changes do not alter already-queued envelopes.
  it('push stamps payload.t from the enqueue-time type; later type changes do not alter queued t', () => {
    let tVal = 1; // sdk-generated
    const storage = memoryStorage();
    const transport = fakeTransport();
    const bus = createBus();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async (e) => ({ ...e.payload, app_key: cfg.appKey }),
      validator: () => true,
      deviceIdTypeNumeric: () => tVal,
    });
    queue.push(env('a', { device_id: 'some-uuid', events: [{ key: 'e1' }] })); // frozen at t=1
    tVal = 0; // type changed to developer-supplied
    queue.push(env('b', { device_id: 'dev-id',   events: [{ key: 'e2' }] })); // frozen at t=0
    const [a, b] = queue.snapshot();
    expect(a.payload.t).toBe(1);
    expect(b.payload.t).toBe(0);
  });

  // Exit-resync rewrites BOTH device_id AND t on temp-placeholder envelopes.
  // Pre-offline envelopes (real device_id) must keep their original t.
  it('rewriteDeviceId rewrites t alongside device_id on temp-placeholder envelopes only', () => {
    let tVal = 1; // sdk-generated
    const storage = memoryStorage();
    const transport = fakeTransport();
    const bus = createBus();
    const logger = createLogger({ appKey: 'K', logLevel: 'warn' });
    const cfg = { appKey: 'K', maxQueueSize: 1000 };
    const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize);
    const queue = createRequestQueue({
      cfg, storage, transport, bus, logger, backoff,
      stamp: async (e) => ({ ...e.payload, app_key: cfg.appKey }),
      validator: () => true,
      deviceIdTypeNumeric: () => tVal,
    });
    // Pre-offline real-id envelope (t=1 sdk-generated)
    queue.push(env('real', { device_id: 'real-user-uuid', events: [{ key: 'pre-offline' }] }));
    // Temp-placeholder envelope (t=2 temporary-id)
    tVal = DEVICE_ID_TYPE_TO_NUMERIC['temporary-id']; // 2
    queue.push(env('tmp', { device_id: TEMPORARY_ID_VALUE, events: [{ key: 'offline-event' }] }));
    // Envelope without device_id — pushed while tVal=2, so IS stamped t:2
    // (the push guard only skips stamping when deviceIdTypeNumeric is absent
    // or returns undefined, not when the envelope merely lacks device_id).
    queue.push(env('noid', { events: [{ key: 'no-device_id' }] }));

    // On temp-exit, rewrite with developer-supplied numeric (0)
    queue.rewriteDeviceId('new-id', 0);

    const [real, tmp, noid] = queue.snapshot();
    // Real-id envelope: device_id unchanged, t unchanged (1)
    expect(real.payload.device_id).toBe('real-user-uuid');
    expect(real.payload.t).toBe(1);
    // Temp-placeholder: device_id rewritten, t rewritten to new type (0)
    expect(tmp.payload.device_id).toBe('new-id');
    expect(tmp.payload.t).toBe(0);
    // No-device_id envelope: device_id untouched (no placeholder to rewrite),
    // t stays at the enqueue-time value of 2 (was tVal=2 when pushed — the
    // rewrite only touches temp-placeholder envelopes).
    expect(noid.payload.device_id).toBeUndefined();
    expect(noid.payload.t).toBe(2);
  });
});
