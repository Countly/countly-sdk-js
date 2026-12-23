import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { events } from '../../../src/plugins/events/index.js';

const tap = () => ({
  name: 'tap',
  install(client, ctx) {
    return {
      directPush: (payload) => ctx.queue.push(ctx.request.build(payload, { deviceId: () => client.deviceId })),
      blocked: () => ctx.tracking.blocked(),
    };
  },
});

afterEach(() => vi.useRealTimers());

describe('client opt-out', () => {
  it('optOut drops events and requests, exposes isOptedOut and persists the flag', async () => {
    const storage = memoryStorage();
    const client = createTestClient({ storage }).use(events()).use(tap());
    await client.ready;
    expect(client.isOptedOut).toBe(false);
    client.optOut();
    expect(client.isOptedOut).toBe(true);
    client.events.track({ key: 'buy' });
    client.tap.directPush({ some_request: 1 });
    const snap = client.snapshotQueues();
    expect(snap.eq).toHaveLength(0);
    expect(snap.rq).toHaveLength(0);
    await Promise.resolve();
    expect(await storage.get('countly:TEST_KEY:optout')).toBe('true');
  });

  it('optIn restores tracking', async () => {
    const client = createTestClient().use(events());
    await client.ready;
    client.optOut();
    client.optIn();
    expect(client.isOptedOut).toBe(false);
    client.events.track({ key: 'buy' });
    expect(client.snapshotQueues().eq).toHaveLength(1);
  });

  it('a persisted opt-out is adopted by the next client on the same storage', async () => {
    const storage = memoryStorage();
    const first = createTestClient({ storage }).use(events());
    await first.ready;
    first.optOut();
    await Promise.resolve();
    const second = createTestClient({ storage }).use(events());
    await second.ready;
    expect(second.isOptedOut).toBe(true);
    second.events.track({ key: 'buy' });
    expect(second.snapshotQueues().eq).toHaveLength(0);
  });

  it('initialOptOut blocks synchronously before ready settles', () => {
    const client = createTestClient({ initialOptOut: true }).use(events());
    client.events.track({ key: 'buy' });
    expect(client.isOptedOut).toBe(true);
    expect(client.snapshotQueues().eq).toHaveLength(0);
  });

  it('ignoreVisitor blocks without reading as an opt-out, and optIn cannot lift it', async () => {
    const client = createTestClient({ ignoreVisitor: true }).use(events()).use(tap());
    await client.ready;
    expect(client.isOptedOut).toBe(false);
    expect(client.tap.blocked()).toBe(true);
    client.optIn();
    client.events.track({ key: 'buy' });
    client.tap.directPush({ some_request: 1 });
    const snap = client.snapshotQueues();
    expect(snap.eq).toHaveLength(0);
    expect(snap.rq).toHaveLength(0);
  });

  it('defers the server-config fetch and health check while opted out and runs them once on optIn', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({
      transport, initialOptOut: true, disableSBSUpdates: false, disableHealthCheck: true,
    }).use(events());
    await client.ready;
    const names = () => inspectRequests(transport).sent.map(r => r.functionName);
    expect(names()).not.toContain('server_config');
    client.optIn();
    await client.flush();
    expect(names().filter(n => n === 'server_config')).toHaveLength(1);
    client.optIn();
    await client.flush();
    expect(names().filter(n => n === 'server_config')).toHaveLength(1);
  });

  it('flush returns promptly while blocked instead of spinning on the held queue', async () => {
    const logs = [];
    const client = createTestClient({ logger: (msg, level) => logs.push(`${level}:${msg}`) }).use(events()).use(tap());
    await client.ready;
    client.tap.directPush({ some_request: 1 });
    client.optOut();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
    expect(logs.some(l => l.includes('flush bail'))).toBe(false);
  });

  it('suspendEventFold stops the heartbeat from folding buffered events for a moment, as the page can also stay', async () => {
    vi.useFakeTimers();
    const client = createTestClient({ disableHeartbeat: false, heartbeatMs: 10, testMode: true }).use(events());
    await client.ready;
    client.events.track({ key: 'kept-in-buffer' });
    client.suspendEventFold();
    await vi.advanceTimersByTimeAsync(50);
    const snap = client.snapshotQueues();
    expect(snap.eq).toHaveLength(1);
    expect(snap.rq).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.snapshotQueues().eq).toHaveLength(0);
    expect(client.snapshotQueues().rq).toHaveLength(1);
    await client.destroy();
  });
});
