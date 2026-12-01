import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('queue management helpers', () => {
  it('flushQueues() discards buffered events + queued requests without sending', async () => {
    const client = createTestClient().use(events()).use(users());
    await client.ready;

    // Buffer an event (held in event queue, not yet in request queue)
    client.events.track({ key: 'before' });
    // Queue a user-details request (lives directly in the request queue)
    client.users.set({ name: 'Alice' });
    client.users.save();

    // Sanity: at least the user_details envelope is in the request queue.
    // (Event queue still buffering.)
    client.flushQueues();

    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    // The consent_to_send envelope may have already drained before our
    // calls; what matters is no `events:` or `user_details:` envelopes
    // leaked through.
    expect(sent.filter(r => r.payload.events)).toHaveLength(0);
    expect(sent.filter(r => r.payload.user_details)).toHaveLength(0);
  });

  it('replaceAllAppKeysInQueueWithCurrentAppKey / removeDifferentAppKeysFromQueue are no-op-safe', async () => {
    const client = createTestClient().use(users());
    await client.ready;
    client.users.set({ name: 'X' });
    client.users.save();
    // Both methods MUST NOT throw and MUST leave the user_details envelope
    // in the queue (our lazy-stamping pipeline never bakes app_key into the
    // payload, so neither helper has anything to do).
    expect(() => client.replaceAllAppKeysInQueueWithCurrentAppKey()).not.toThrow();
    expect(() => client.removeDifferentAppKeysFromQueue()).not.toThrow();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent.find(r => r.payload.user_details)).toBeDefined();
  });

  it('addDirectRequest(fields) enqueues a raw /i envelope with the given fields', async () => {
    const client = createTestClient();
    await client.ready;

    client.addDirectRequest({ foo: 'bar', n: 42 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent.filter(r => r.payload.foo === 'bar');
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('https://test.count.ly/i');
    expect(sent[0].payload.foo).toBe('bar');
    expect(sent[0].payload.n).toBe(42);
    // The builder also stamps device_id / app_key / timestamp.
    expect(sent[0].payload.device_id).toBeDefined();
    expect(sent[0].payload.app_key).toBe('TEST_KEY');
  });

  it('addDirectRequest respects requireConsent gate when no consents given', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.addDirectRequest({ foo: 'bar' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent.filter(r => r.payload.foo === 'bar');
    expect(sent).toHaveLength(0);
  });
});
