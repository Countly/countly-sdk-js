// Batch mode becomes the DEFAULT: per-key
// userData operators accumulate into one pending custom block and save()
// flushes them as a SINGLE user_details request — matching legacy
// Countly.userData semantics. `users({ batch: false })` restores per-op
// immediate sends. set() (the object user_details path) stays immediate.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('users batch-by-default', () => {
  it('accumulates operator methods and save() sends ONE user_details request', async () => {
    const client = createTestClient().use(users());
    await client.ready;
    client.users.setProperty('plan', 'pro');
    client.users.inc('runs');
    client.users.push('tags', 'a');
    client.users.save();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.filter((r) => r.payload.user_details);
    expect(sent).toHaveLength(1);
    const ud = typeof sent[0].payload.user_details === 'string'
      ? JSON.parse(sent[0].payload.user_details) : sent[0].payload.user_details;
    expect(ud).toEqual({
      custom: { plan: 'pro', runs: { $inc: 1 }, tags: { $push: ['a'] } },
    });
  });

  it('set() stays immediate even in default batch mode', async () => {
    const client = createTestClient().use(users());
    await client.ready;
    client.users.set({ username: 'wire' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.filter((r) => r.payload.user_details);
    expect(sent).toHaveLength(1);
  });

  it('pending ops flush ahead of a new event (chokepoint) without an explicit save()', async () => {
    const client = createTestClient().use(users()).use(events());
    await client.ready;
    client.users.inc('runs');
    client.events.track({ key: 'after_op' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const upIdx = sent.findIndex((r) => r.payload.user_details);
    const evIdx = sent.findIndex((r) => r.payload.events);
    expect(upIdx).toBeGreaterThanOrEqual(0);
    expect(evIdx).toBeGreaterThanOrEqual(0);
    expect(upIdx).toBeLessThan(evIdx);
  });

  it('users({ batch: false }) restores per-op immediate sends', async () => {
    const client = createTestClient().use(users({ batch: false }));
    await client.ready;
    client.users.setProperty('plan', 'pro');
    client.users.inc('runs');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.filter((r) => r.payload.user_details);
    expect(sent).toHaveLength(2);
  });
});
