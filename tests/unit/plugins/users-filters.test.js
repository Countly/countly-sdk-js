import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const details = (client) => client.snapshotQueues().rq.map((e) => e.payload.user_details).filter(Boolean);
const build = (c) => createTestClient({ testMode: true, behaviorSettings: { c } }).use(events()).use(users());

describe('user property filters upb/upw (guide § SDK Behavior Settings)', () => {
  it('upb removes listed custom properties and never a named property', async () => {
    const client = build({ upb: ['email', 'secret'] });
    await client.ready;
    client.users.set({ email: 'a@b.c', custom: { secret: 1, ok: 2 } });
    client.users.save();
    expect(details(client)).toEqual([{ email: 'a@b.c', custom: { ok: 2 } }]);
  });

  it('upb applies to property modifiers too', async () => {
    const client = build({ upb: ['secret'] });
    await client.ready;
    client.users.inc('secret', 1);
    client.users.inc('open', 1);
    await client.users.save();
    expect(details(client)).toEqual([{ custom: { open: { $inc: 1 } } }]);
  });

  it('upw keeps only the listed custom properties', async () => {
    const client = build({ upw: ['only'] });
    await client.ready;
    client.users.set({ name: 'N', custom: { only: 1, other: 2 } });
    client.users.save();
    expect(details(client)).toEqual([{ name: 'N', custom: { only: 1 } }]);
  });

  it('an empty blacklist is ignored, so the whitelist next to it applies', async () => {
    const client = build({ upb: [], upw: ['only'] });
    await client.ready;
    client.users.set({ custom: { only: 1, other: 2 } });
    client.users.save();
    expect(details(client)).toEqual([{ custom: { only: 1 } }]);
  });

  it('a non-empty blacklist wins over a non-empty whitelist', async () => {
    const client = build({ upb: ['other'], upw: ['only'] });
    await client.ready;
    client.users.set({ custom: { only: 1, other: 2, third: 3 } });
    client.users.save();
    expect(details(client)).toEqual([{ custom: { only: 1, third: 3 } }]);
  });
});
