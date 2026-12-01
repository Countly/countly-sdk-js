import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const userDetails = (client) => client.snapshotQueues().rq.filter((e) => e.payload.user_details).map((e) => e.payload.user_details);

describe('user profiles (guide § User Profiles)', () => {
  it('clear() discards the pending changes without sending them', async () => {
    const client = createTestClient({ testMode: true }).use(users());
    await client.ready;
    client.users.setProperty('plan', 'pro');
    client.users.inc('visits');
    client.users.clear();
    client.users.save();
    expect(userDetails(client)).toEqual([]);
  });

  it('the pending changes are saved automatically when they reach the upcl limit', async () => {
    const client = createTestClient({ testMode: true, behaviorSettings: { c: { upcl: 3 } } }).use(users());
    await client.ready;
    client.users.setProperty('a', 1);
    client.users.setProperty('b', 2);
    expect(userDetails(client)).toEqual([]);
    client.users.setProperty('c', 3);
    expect(userDetails(client)).toEqual([{ custom: { a: 1, b: 2, c: 3 } }]);
  });

  it('the pending changes are saved on every tick of the update timer', async () => {
    const client = createTestClient({ testMode: true, disableHeartbeat: false, sessionUpdateSeconds: 30 }).use(users());
    await client.ready;
    client.users.setProperty('plan', 'pro');
    await vi.advanceTimersByTimeAsync(29_000);
    expect(userDetails(client)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(userDetails(client)).toEqual([{ custom: { plan: 'pro' } }]);
    await client.destroy();
  });

  it('user properties given in the config are saved at the end of init', async () => {
    const client = createTestClient({ testMode: true, userProperties: { name: 'Ada', email: 'ada@example.com', plan: 'pro' } }).use(users());
    await client.ready;
    await vi.advanceTimersByTimeAsync(5);
    expect(userDetails(client)).toEqual([{ name: 'Ada', email: 'ada@example.com', custom: { plan: 'pro' } }]);
  });

  it('user properties in the config wait for the "users" consent', async () => {
    const client = createTestClient({ testMode: true, requireConsent: true, userProperties: { plan: 'pro' } }).use(users());
    await client.ready;
    await vi.advanceTimersByTimeAsync(5);
    expect(userDetails(client)).toEqual([]);
  });
});
