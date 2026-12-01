import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('a request dropped by age when it is about to be sent (guide § Request Drop by Age, Health Checks w330)', () => {
  it('is logged as a warning and counted as w330', async () => {
    const storage = memoryStorage();
    const transport = fakeTransport();
    const lines = [];
    const client = createTestClient({
      storage, transport, maxRequestAgeHours: 1,
      logger: (message, level) => lines.push([level, message]),
    });
    await client.ready;
    client.addDirectRequest({ probe: 'old' });
    vi.setSystemTime(Date.now() + 2 * 3600 * 1000);
    await client._drainQueueOnce();
    expect(transport.sent.filter((r) => r.payload.probe)).toEqual([]);
    expect(lines.some(([level, message]) => level === 'warn' && /older than the drop age/.test(message))).toBe(true);
    client._persistQueuesNow();
    await vi.advanceTimersByTimeAsync(0);
    const stored = JSON.parse(await storage.get('countly:TEST_KEY:healthCheck'));
    expect(stored.LC.w330).toBe(1);
  });
});
