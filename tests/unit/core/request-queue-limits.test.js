import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport, memoryStorage } from '../../../src/testing/index.js';

const NOW = 1716800000000;
const HOUR = 3600 * 1000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => vi.useRealTimers());

const envelope = (n, ts) => ({ id: `s${n}`, url: '/i', method: 'POST', payload: { device_id: 'd', timestamp: ts, n }, enqueuedAt: ts, validator: 'strict' });
const storedQueue = async (envelopes) => {
  const storage = memoryStorage();
  await storage.set('countly:TEST_KEY:queue', JSON.stringify(envelopes));
  return storage;
};
const queued = (client) => client.snapshotQueues().rq.map((e) => e.payload.n);

describe('queue size limit (guide § Queue Size Limit)', () => {
  it('keeps exactly maxQueueSize requests, dropping the oldest', async () => {
    const client = createTestClient({ maxQueueSize: 3, testMode: true });
    await client.ready;
    for (let n = 0; n < 6; n++) client.addDirectRequest({ n });
    expect(queued(client)).toEqual([3, 4, 5]);
  });

  it('the server rqs overrides the developer limit', async () => {
    const client = createTestClient({ maxQueueSize: 5, testMode: true, behaviorSettings: { c: { rqs: 2 } } });
    await client.ready;
    for (let n = 0; n < 4; n++) client.addDirectRequest({ n });
    expect(queued(client)).toEqual([2, 3]);
  });

  it('a queue far over its limit shrinks by at most 100 per new request', async () => {
    const storage = await storedQueue(Array.from({ length: 250 }, (_, n) => envelope(n, NOW)));
    const client = createTestClient({ storage, maxQueueSize: 10, testMode: true });
    await client.ready;
    expect(client.snapshotQueues().rq).toHaveLength(250);
    client.addDirectRequest({ n: 'a' });
    expect(client.snapshotQueues().rq).toHaveLength(150);
    client.addDirectRequest({ n: 'b' });
    expect(client.snapshotQueues().rq).toHaveLength(50);
    client.addDirectRequest({ n: 'c' });
    expect(queued(client)).toEqual([243, 244, 245, 246, 247, 248, 249, 'a', 'b', 'c']);
  });

  it('disableGradualRequestCleaner trims the whole overflow at once', async () => {
    const storage = await storedQueue(Array.from({ length: 250 }, (_, n) => envelope(n, NOW)));
    const client = createTestClient({ storage, maxQueueSize: 10, testMode: true, disableGradualRequestCleaner: true });
    await client.ready;
    client.addDirectRequest({ n: 'new' });
    expect(client.snapshotQueues().rq).toHaveLength(10);
    expect(queued(client)[9]).toBe('new');
  });

  it('when the queue is full, requests older than the drop age go first', async () => {
    const storage = await storedQueue([envelope('old', NOW - 3 * HOUR), envelope('f1', NOW), envelope('f2', NOW)]);
    const client = createTestClient({ storage, maxQueueSize: 3, testMode: true, behaviorSettings: { c: { dort: 1 } } });
    await client.ready;
    client.addDirectRequest({ n: 'f3' });
    expect(queued(client)).toEqual(['f1', 'f2', 'f3']);
  });
});

describe('request drop by age (guide § Request Drop by Age)', () => {
  it('a drop age of 0 turns dropping off', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const storage = await storedQueue([envelope('old', NOW - 3 * HOUR)]);
    const client = createTestClient({ storage, transport, maxRequestAgeHours: 0 });
    await client.flush();
    expect(transport.sent.map((r) => r.payload.n)).toEqual(['old']);
  });

  it('the server dort drops older requests when they are about to be sent', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const storage = await storedQueue([envelope('old', NOW - 3 * HOUR), envelope('fresh', NOW)]);
    const client = createTestClient({ storage, transport, behaviorSettings: { c: { dort: 1 } } });
    await client.flush();
    expect(transport.sent.map((r) => r.payload.n)).toEqual(['fresh']);
  });
});

describe('rr (guide § Making Requests)', () => {
  it('a queued request carries the number of requests waiting behind it', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true });
    await client.ready;
    for (let n = 0; n < 3; n++) client.addDirectRequest({ n });
    client.setTestMode(false);
    await client.flush();
    expect(transport.sent.map((r) => r.payload.rr)).toEqual([2, 1, 0]);
  });

  it('an immediate request carries the number of requests in the queue', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true, disableHealthCheck: false });
    client.addDirectRequest({ n: 1 });
    client.addDirectRequest({ n: 2 });
    await client.ready;
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const hc = transport.sent.find((r) => r.payload.hc !== undefined);
    expect(hc.payload.rr).toBe(2);
  });
});
