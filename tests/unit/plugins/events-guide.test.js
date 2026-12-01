import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const queued = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq];
};
const build = () => {
  const logs = [];
  const client = createTestClient({ testMode: true, logger: (msg, level) => logs.push([level, msg]) }).use(events()).use(views());
  return { client, logs };
};

describe('recordEvent values (guide § Events, recordEvent)', () => {
  it('a count below 1 and a negative duration are ignored with a warning; a negative sum is kept', async () => {
    const { client, logs } = build();
    await client.ready;
    client.events.track({ key: 'zero', count: 0 });
    client.events.track({ key: 'negative', count: -3, dur: -5, sum: -10 });
    const [zero, negative] = queued(client);
    expect(zero.count).toBe(1);
    expect(negative.count).toBe(1);
    expect(negative.dur ?? 0).toBe(0);
    expect(negative.sum).toBe(-10);
    expect(logs.filter(([level, msg]) => level === 'warn' && msg.startsWith('recordEvent'))).toHaveLength(3);
  });
});

describe('values JSON cannot encode (guide § Conventions, never throw)', () => {
  it('a sum that is not a number is ignored with a warning, and storing and sending keep working', async () => {
    const { client, logs } = build();
    await client.ready;
    client.events.track({ key: 'refund', sum: BigInt(5) });
    await vi.advanceTimersByTimeAsync(1_000);
    const [refund] = queued(client);
    expect(refund.key).toBe('refund');
    expect(refund.sum).toBeUndefined();
    expect(logs.some(([level, msg]) => level === 'warn' && /sum/.test(msg))).toBe(true);
  });
});

describe('peid (guide § Events, recordEvent)', () => {
  it('links custom events only: an empty string first, internal events neither get it nor move the chain', async () => {
    const { client } = build();
    await client.ready;
    client.events.track({ key: 'first' });
    client.views.track('Home');
    client.events.track({ key: 'second' });
    const [first, view, second] = queued(client);
    expect(first.peid).toBe('');
    expect(view.peid).toBeUndefined();
    expect(second.peid).toBe(first.id);
  });
});
