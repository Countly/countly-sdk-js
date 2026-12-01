import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequestQueue } from '../../../src/core/request-queue.js';
import { createEventQueue } from '../../../src/core/event-queue.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { createBackoff } from '../../../src/core/backoff.js';
import { createLogger } from '../../../src/core/logger.js';
import { BusEvent, DEFAULT_CONFIG } from '../../../src/core/constants.js';

const setupRequestQueue = (extra = {}) => {
  const transport = fakeTransport({ alwaysOk: true });
  const bus = createBus();
  const cfg = { appKey: 'K', maxQueueSize: 1000, url: 'https://t' };
  const queue = createRequestQueue({
    cfg, storage: memoryStorage(), transport, bus,
    logger: createLogger({ appKey: 'K', logLevel: 'warn' }),
    backoff: createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize),
    stamp: async (env) => ({ ...env.payload, app_key: cfg.appKey }),
    validator: () => true,
    ...extra,
  });
  return { queue, transport, bus };
};

const env = (id, payload = {}) => ({ id, url: '/i', method: 'POST', payload, enqueuedAt: Date.now(), validator: 'strict' });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('RequestQueue — isBlocked option', () => {
  it('drops pushes while blocked and emits no REQUEST_ENQUEUED', () => {
    const { queue, bus } = setupRequestQueue({ isBlocked: () => true });
    const enqueued = vi.fn();
    bus.on(BusEvent.REQUEST_ENQUEUED, enqueued);
    queue.push(env(1, { a: 1 }));
    expect(queue.length()).toBe(0);
    expect(enqueued).not.toHaveBeenCalled();
  });

  it('holds already-queued envelopes while blocked and drains them once unblocked', async () => {
    let blocked = false;
    const { queue, transport } = setupRequestQueue({ isBlocked: () => blocked });
    queue.push(env(1, { a: 1 }));
    blocked = true;
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(0);
    expect(await queue.drainForJourney()).toBe(false);
    blocked = false;
    await queue.drainOnce();
    expect(transport.sent).toHaveLength(1);
  });
});

describe('RequestQueue — beforePush option', () => {
  it('runs beforePush with the envelope ahead of enqueue', () => {
    const seen = [];
    const { queue } = setupRequestQueue({ beforePush: (e) => seen.push({ id: e.id, lengthAtCall: queue.length() }) });
    queue.push(env(7, { a: 1 }));
    expect(seen).toEqual([{ id: 7, lengthAtCall: 0 }]);
    expect(queue.length()).toBe(1);
  });

  it('does not run beforePush for a blocked push', () => {
    const beforePush = vi.fn();
    const { queue } = setupRequestQueue({ isBlocked: () => true, beforePush });
    queue.push(env(1));
    expect(beforePush).not.toHaveBeenCalled();
  });
});

describe('EventQueue — isBlocked option', () => {
  it('drops events while blocked without touching the flush hook or the bus', () => {
    const bus = createBus();
    const queued = vi.fn();
    bus.on(BusEvent.EVENT_QUEUED, queued);
    const onBeforeEvent = vi.fn();
    const pushed = [];
    const q = createEventQueue({
      maxEventBatchSize: 1, bus, isBlocked: () => true, onBeforeEvent,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    q.push({ key: 'a' });
    expect(q.length()).toBe(0);
    expect(pushed).toHaveLength(0);
    expect(queued).not.toHaveBeenCalled();
    expect(onBeforeEvent).not.toHaveBeenCalled();
  });

  it('buffers again once unblocked', () => {
    let blocked = true;
    const pushed = [];
    const q = createEventQueue({
      maxEventBatchSize: 5, bus: createBus(), isBlocked: () => blocked,
      pushRequest: (req) => pushed.push(req),
      buildRequest: (events) => ({ payload: { events } }),
    });
    q.push({ key: 'dropped' });
    blocked = false;
    q.push({ key: 'kept' });
    expect(q.snapshot().map(e => e.key)).toEqual(['kept']);
  });
});
