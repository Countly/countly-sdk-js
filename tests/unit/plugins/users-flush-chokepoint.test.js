import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const quiet = { setInterval: () => 0, clearInterval: () => {}, inactivityMin: 0 };

describe('users batch flush via chokepoints', () => {
  it('A: recording an event flushes the batch accumulator first (user_details before the folded event)', async () => {
    const client = createTestClient().use(users({ batch: true })).use(events({ maxEventBatchSize: 1 }));
    await client.flush();
    client.users.inc('x');             // pending (not sent)
    client.events.track({ key: 'E' }); // chokepoint A flushes pending first, then buffers E
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.map(r => r.payload);
    const udIdx = sent.findIndex(p => p.user_details);
    const evIdx = sent.findIndex(p => p.events);
    expect(udIdx).toBeGreaterThanOrEqual(0);
    expect(evIdx).toBeGreaterThan(udIdx);   // user_details(x) ships BEFORE the event
    expect(sent[udIdx].user_details.custom).toMatchObject({ x: { '$inc': 1 } });
  });

  it('B: a direct session request flushes the batch accumulator first', async () => {
    const client = createTestClient().use(users({ batch: true })).use(sessions(quiet));
    await client.flush();
    client.users.inc('x');
    client.sessions.begin();           // chokepoint B flushes pending before begin_session
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.map(r => r.payload);
    const udIdx = sent.findIndex(p => p.user_details);
    const bsIdx = sent.findIndex(p => p.begin_session);
    expect(udIdx).toBeGreaterThanOrEqual(0);
    expect(bsIdx).toBeGreaterThan(udIdx);
  });

  it('set() in batch mode joins the accumulated ops; the flush sends both in one user_details', async () => {
    const client = createTestClient().use(users({ batch: true }));
    await client.flush();
    client.users.inc('x');
    client.users.set({ name: 'foo' });
    await client.flush();
    const ud = inspectRequests(client.config.transport).sent.map(r => r.payload).filter(p => p.user_details);
    expect(ud).toHaveLength(1);
    expect(ud[0].user_details).toMatchObject({ name: 'foo', custom: { x: { '$inc': 1 } } });
  });

  it('the chokepoint flush first sends the events recorded before the profile change', async () => {
    const client = createTestClient().use(users({ batch: true })).use(events());
    await client.flush();
    client.events.track({ key: 'E1' });   // buffered (default batch size > 1)
    client.users.inc('x');                // pending
    client.events.track({ key: 'E2' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.map(r => r.payload);
    expect(sent.map(p => (p.events ? p.events.map(e => e.key).join('+') : (p.user_details ? 'user_details' : '?'))))
      .toEqual(['E1', 'user_details', 'E2']);
  });

  it('default (non-batch) users() is unchanged: each op sends immediately, no chokepoint effect', async () => {
    const client = createTestClient().use(users()).use(events());
    await client.flush();
    client.users.inc('x');                 // sent immediately (no pending)
    client.events.track({ key: 'E' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.map(r => r.payload);
    expect(sent.filter(p => p.user_details)).toHaveLength(1); // exactly one, from inc — no extra flush
  });
});
