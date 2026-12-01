import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const storedRequest = (appKey) => ({
  id: 900, url: '/i', method: 'POST', enqueuedAt: 1716800000000, validator: 'strict',
  payload: { app_key: appKey, device_id: 'd1', timestamp: 1716800000000, hour: 10, dow: 1, tz: 0, sdk_name: 'n', sdk_version: 'v', t: 0, events: [{ key: 'old' }] },
});

describe('stored requests keep their app key (guide § SDK Storage and Requests, Storage)', () => {
  it('a queued request holds the app key it was created with', async () => {
    const client = createTestClient({ testMode: true }).use(events());
    await client.ready;
    client.events.track({ key: 'e' });
    client.events.flush();
    const [env] = client.snapshotQueues().rq;
    expect(env.payload.app_key).toBe('TEST_KEY');
  });

  it('a stored request created for another app key is sent with that key', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:queue', JSON.stringify([storedRequest('OLD_KEY')]));
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ storage, transport });
    await client.ready;
    await client.flush();
    const sent = transport.sent.find((r) => r.url.endsWith('/i') && r.payload.events);
    expect(sent.payload.app_key).toBe('OLD_KEY');
  });

  it('the queue operations move such requests to the current app key, or drop them', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:queue', JSON.stringify([storedRequest('OLD_KEY'), { ...storedRequest('OLD_KEY'), id: 901 }]));
    const client = createTestClient({ storage, testMode: true });
    await client.ready;
    client.replaceAllAppKeysInQueueWithCurrentAppKey();
    expect(client.snapshotQueues().rq.map((e) => e.payload.app_key)).toEqual(['TEST_KEY', 'TEST_KEY']);

    const second = memoryStorage();
    await second.set('countly:TEST_KEY:queue', JSON.stringify([storedRequest('OLD_KEY')]));
    const other = createTestClient({ storage: second, testMode: true }).use(events());
    await other.ready;
    other.events.track({ key: 'current' });
    other.events.flush();
    other.removeDifferentAppKeysFromQueue();
    expect(other.snapshotQueues().rq.map((e) => e.payload.app_key)).toEqual(['TEST_KEY']);
  });
});
