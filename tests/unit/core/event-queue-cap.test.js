import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('event queue limit (guide § SDK Storage and Requests, Event Queue)', () => {
  it('moves the events into a request when 1,000 are buffered, also with a higher batch size, and drops none', async () => {
    const logs = [];
    const client = createTestClient({ testMode: true, testModeEq: true, maxEventBatchSize: 5000, logger: (msg, level) => logs.push([level, msg]) }).use(events());
    await client.ready;
    for (let i = 0; i < 1003; i++) client.events.track({ key: `e${i}` });
    const { eq, rq } = client.snapshotQueues();
    expect(rq).toHaveLength(1);
    expect(rq[0].payload.events).toHaveLength(1000);
    expect(rq[0].payload.events[0].key).toBe('e0');
    expect(rq[0].payload.events[999].key).toBe('e999');
    expect(eq.map((e) => e.key)).toEqual(['e1000', 'e1001', 'e1002']);
    expect(logs.filter(([level, msg]) => level === 'warn' && /event/i.test(msg))).toHaveLength(0);
  });
});
