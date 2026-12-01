import { describe, it, expect, vi } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';

// A tap plugin that registers a recording flusher and exposes the two enqueue
// primitives so the test can drive them directly.
function tap(calls) {
  return {
    name: 'tap',
    install(_client, ctx) {
      ctx.onFlushPendingUserData(() => calls.push('flush'));
      return {
        directPush: (payload) => ctx.queue.push(ctx.request.build(payload, { deviceId: () => _client.deviceId })),
        // A plain event object is enough to exercise the eventQueue.push chokepoint
        // (filterEvent only reads key/segmentation; the flusher fires at the top).
        eventPush:  (ev) => ctx.events.push(ev),
      };
    },
  };
}

describe('pending user-data flush chokepoint', () => {
  it('chokepoint B: a foreign direct request fires the flusher first', async () => {
    const calls = [];
    const client = createTestClient().use(tap(calls));
    // await ready, NOT flush(): client.flush() itself fires the pending
    // user-data flusher, which would pollute `calls`.
    await client.ready;
    client.tap.directPush({ some_request: 1 });
    expect(calls).toEqual(['flush']);
  });

  it('chokepoint B: a {user_details} or {events} request does NOT fire the flusher', async () => {
    const calls = [];
    const client = createTestClient().use(tap(calls));
    // await ready, NOT flush(): client.flush() itself fires the pending
    // user-data flusher, which would pollute `calls`.
    await client.ready;
    client.tap.directPush({ user_details: '{}' });
    client.tap.directPush({ events: '[]' });
    expect(calls).toEqual([]);
  });

  it('chokepoint A: recording an event fires the flusher before buffering', async () => {
    const calls = [];
    const client = createTestClient().use(tap(calls));
    // await ready, NOT flush(): client.flush() itself fires the pending
    // user-data flusher, which would pollute `calls`.
    await client.ready;
    client.tap.eventPush({ key: 'x', count: 1 });
    expect(calls).toEqual(['flush']);
  });

  it('re-entrancy: a flusher that itself pushes does not recurse infinitely', async () => {
    const calls = [];
    const reentrant = {
      name: 'reentrant',
      install(_client, ctx) {
        ctx.onFlushPendingUserData(() => {
          calls.push('flush');
          ctx.queue.push(ctx.request.build({ user_details: '{}' }, { deviceId: () => _client.deviceId }));
        });
        return { go: () => ctx.queue.push(ctx.request.build({ some_request: 1 }, { deviceId: () => _client.deviceId })) };
      },
    };
    const client = createTestClient().use(reentrant);
    await client.ready;   // not flush() — it fires the flusher
    client.reentrant.go();
    expect(calls).toEqual(['flush']); // exactly once
  });
});
