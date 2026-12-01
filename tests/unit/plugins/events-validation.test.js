import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const NOW = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => vi.useRealTimers());

const queued = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq];
};
const build = () => {
  const logs = [];
  const client = createTestClient({ testMode: true, logger: (msg, level) => logs.push([level, msg]) }).use(events());
  return { client, logs };
};
const warnings = (logs, prefix) => logs.filter(([level, msg]) => level === 'warn' && msg.startsWith(prefix));

describe('event values (guide § Events, recordEvent and endEvent)', () => {
  it('a count that is not a whole number is ignored with a warning, and 1 is used', async () => {
    const { client, logs } = build();
    await client.ready;
    client.events.track({ key: 'fraction', count: 2.5 });
    const [fraction] = queued(client);
    expect(fraction.count).toBe(1);
    expect(warnings(logs, 'recordEvent')).toHaveLength(1);
  });

  it('endEvent checks its values like recordEvent: count, sum and segmentation value types', async () => {
    const { client, logs } = build();
    await client.ready;
    client.events.startEvent('checkout');
    vi.advanceTimersByTime(3000);
    client.events.endEvent({ key: 'checkout', count: -5, sum: 'ten', segmentation: { nested: { a: 1 }, nothing: null, plan: 'pro' } });
    const [checkout] = queued(client);
    expect(checkout.count).toBe(1);
    expect(checkout.sum).toBeUndefined();
    expect(checkout.segmentation).toEqual({ plan: 'pro' });
    expect(checkout.dur).toBe(3);
    expect(warnings(logs, 'endEvent')).toHaveLength(4);
  });

  it('endEvent cuts the segmentation to the internal limits like recordEvent', async () => {
    const logs = [];
    const client = createTestClient({ testMode: true, maxValueSize: 5, logger: (msg, level) => logs.push([level, msg]) }).use(events());
    await client.ready;
    client.events.startEvent('timed');
    client.events.endEvent({ key: 'timed', segmentation: { plan: 'enterprise' } });
    const [timed] = queued(client);
    expect(timed.segmentation).toEqual({ plan: 'enter' });
  });
});

describe('past events (guide § Events, recordPastEvent)', () => {
  for (const timestamp of [0, -5, 'yesterday']) {
    it(`a timestamp of ${JSON.stringify(timestamp)} is ignored with a warning, and the event is recorded now`, async () => {
      const { client, logs } = build();
      await client.ready;
      client.events.track({ key: 'past', timestamp });
      const [past] = queued(client);
      expect(past.timestamp).toBeGreaterThanOrEqual(NOW);
      expect(warnings(logs, 'recordEvent')).toHaveLength(1);
    });
  }

  it('a valid past timestamp is used as given, with the hour and day of week of that moment', async () => {
    const { client } = build();
    await client.ready;
    const past = NOW - 3 * 24 * 3600 * 1000 - 5 * 3600 * 1000;
    client.events.track({ key: 'past', timestamp: past });
    const [event] = queued(client);
    const d = new Date(past);
    expect([event.timestamp, event.hour, event.dow]).toEqual([past, d.getHours(), d.getDay()]);
  });
});

describe('time of events (guide § Recording Time of Data)', () => {
  it('an event carries timestamp, hour and dow but no tz; the request carries tz', async () => {
    const { client } = build();
    await client.ready;
    client.events.track({ key: 'login' });
    client.events.flush();
    const [request] = client.snapshotQueues().rq;
    const [event] = request.payload.events;
    expect(Object.keys(event)).toEqual(expect.arrayContaining(['timestamp', 'hour', 'dow']));
    expect(event).not.toHaveProperty('tz');
    expect(request.payload.tz).toBe(-new Date(NOW).getTimezoneOffset());
  });
});

describe('cancelEvent (guide § Events, cancelEvent)', () => {
  it('a key that is not running is ignored with a warning', async () => {
    const { client, logs } = build();
    await client.ready;
    expect(client.events.cancelEvent('never-started')).toBe(false);
    expect(warnings(logs, 'cancelEvent')).toHaveLength(1);
    client.events.startEvent('running');
    expect(client.events.cancelEvent('running')).toBe(true);
    expect(warnings(logs, 'cancelEvent')).toHaveLength(1);
  });
});
