import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(1_000);

describe('halt (guide § General SDK Structure, Halt)', () => {
  it('logs a warning and deletes everything the instance stored, also the unsent data', async () => {
    const logs = [];
    const storage = memoryStorage();
    const client = createTestClient({ storage, testMode: true, logger: (msg, level) => logs.push([level, msg]) }).use(events());
    await client.ready;
    client.events.track({ key: 'unsent' });
    client.events.flush();
    client.events.track({ key: 'buffered' });
    await settle();
    expect((await storage.keys('countly:TEST_KEY:')).length).toBeGreaterThan(0);

    client.halt();
    await settle();
    expect(await storage.keys('countly:TEST_KEY:')).toEqual([]);
    expect(client.snapshotQueues()).toEqual({ eq: [], rq: [] });
    expect(logs.some(([level, msg]) => level === 'warn' && /halt/.test(msg))).toBe(true);
  });

  it('deletes only the storage of the instance it is called on', async () => {
    const storage = memoryStorage();
    const first = createTestClient({ storage, appKey: 'FIRST' }).use(events());
    const second = createTestClient({ storage, appKey: 'SECOND' }).use(events());
    await Promise.all([first.ready, second.ready]);
    await settle();
    first.halt();
    await settle();
    expect(await storage.keys('countly:FIRST:')).toEqual([]);
    expect((await storage.keys('countly:SECOND:')).length).toBeGreaterThan(0);
  });
});
