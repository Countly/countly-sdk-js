import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const details = (client) => client.snapshotQueues().rq.map((r) => r.payload.user_details).filter(Boolean);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('setProperties waits for save (guide § User Profiles, setProperties)', () => {
  it('predefined and custom values are not sent until save()', async () => {
    const client = createTestClient().use(events()).use(users());
    await client.ready;
    client.users.set({ name: 'Ann', custom: { plan: 'gold' } });
    expect(details(client)).toEqual([]);
    await client.users.save();
    expect(details(client)).toEqual([{ name: 'Ann', custom: { plan: 'gold' } }]);
  });

  it('a new value for a pending key replaces the pending one', async () => {
    const client = createTestClient().use(events()).use(users());
    await client.ready;
    client.users.set({ name: 'A', custom: { plan: 'free' } });
    client.users.set({ name: 'B', custom: { plan: 'gold' } });
    await client.users.save();
    expect(details(client)).toEqual([{ name: 'B', custom: { plan: 'gold' } }]);
  });

  it('values and modifiers of other keys go out together in one save', async () => {
    const client = createTestClient().use(events()).use(users());
    await client.ready;
    client.users.set({ email: 'a@b.c', custom: { level: 5 } });
    client.users.inc('score');
    await client.users.save();
    expect(details(client)).toEqual([{ email: 'a@b.c', custom: { level: 5, score: { $inc: 1 } } }]);
  });

  it('clear() discards pending predefined values too', async () => {
    const client = createTestClient().use(events()).use(users());
    await client.ready;
    client.users.set({ name: 'Ann' });
    client.users.clear();
    await client.users.save();
    expect(details(client)).toEqual([]);
  });

  it('the legacy user_details call waits for it too', async () => {
    const Countly = wireLegacyShim({
      buildClient: (init) => createTestClient({ ...init, storage: memoryStorage() }).use(events()).use(users()),
    });
    const instance = Countly.init({ app_key: 'LEGACY_USERS', url: 'https://test.count.ly' });
    await instance.ready;
    Countly.user_details({ name: 'Ann' });
    expect(details(instance)).toEqual([]);
    Countly.userData.save();
    expect(details(instance).map((d) => d.name)).toEqual(['Ann']);
    Countly.halt();
  });
});
