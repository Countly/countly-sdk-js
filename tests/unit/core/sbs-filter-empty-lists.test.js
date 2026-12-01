import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const queued = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq];
};
const build = (c) => createTestClient({ testMode: true, behaviorSettings: { c } }).use(events());

describe('empty filter lists are ignored (guide § SDK Behavior Settings, Listing Filters)', () => {
  it('an empty event blacklist leaves the event whitelist in force', async () => {
    const client = build({ eb: [], ew: ['allowed'] });
    await client.ready;
    client.events.track({ key: 'allowed' });
    client.events.track({ key: 'other' });
    expect(queued(client).map((e) => e.key)).toEqual(['allowed']);
  });

  it('an empty segmentation blacklist leaves the segmentation whitelist in force', async () => {
    const client = build({ sb: [], sw: ['keep'] });
    await client.ready;
    client.events.track({ key: 'e', segmentation: { keep: 1, drop: 2 } });
    expect(queued(client)[0].segmentation).toEqual({ keep: 1 });
  });

  it('an empty per-event segmentation blacklist leaves the per-event whitelist in force', async () => {
    const client = build({ esb: { e: [] }, esw: { e: ['keep'] } });
    await client.ready;
    client.events.track({ key: 'e', segmentation: { keep: 1, drop: 2 } });
    expect(queued(client)[0].segmentation).toEqual({ keep: 1 });
  });

  it('a non-empty blacklist still wins over a non-empty whitelist', async () => {
    const client = build({ eb: ['blocked'], ew: ['blocked', 'allowed'], sb: ['drop'], sw: ['drop', 'keep'] });
    await client.ready;
    client.events.track({ key: 'blocked' });
    client.events.track({ key: 'allowed', segmentation: { keep: 1, drop: 2, extra: 3 } });
    expect(queued(client).map((e) => e.key)).toEqual(['allowed']);
    expect(queued(client)[0].segmentation).toEqual({ keep: 1, extra: 3 });
  });
});
