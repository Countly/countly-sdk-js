import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

// Repro for the "events never flush with the heartbeat" bug in the modern
// (non-legacy) entries. Events buffer in memory and are folded into a request
// only when push() hits maxEventBatchSize (default 100) — there is no periodic
// fold on the core heartbeat (the legacy shim has its own folding heartbeat,
// but createClient()-based browser/edge apps do not). So a normal app that
// records a handful of events/views below the threshold never sends them.

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1716800000000); });
afterEach(() => vi.useRealTimers());

describe('core heartbeat folds the buffered event queue', () => {
  it('sends buffered events on the next heartbeat tick even below maxEventBatchSize', async () => {
    const client = createTestClient({ heartbeatMs: 500, disableHeartbeat: false }).use(events());
    await client.ready;

    // Three custom events — far below the 100-event batch threshold, so the
    // push()-time fold never fires.
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });
    client.events.track({ key: 'c' });

    // Not sent yet: no explicit flush(), threshold not reached.
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);

    // One heartbeat tick must fold the buffer into an /i request and send it.
    await vi.advanceTimersByTimeAsync(600);

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events.map((e) => e.key)).toEqual(['a', 'b', 'c']);
  });

  it('folds at most one SBS `eqs` batch per tick (parity with the legacy shim)', async () => {
    const client = createTestClient({ heartbeatMs: 500, disableHeartbeat: false, behaviorSettings: { c: { eqs: 2 } } }).use(events());
    await client.ready;
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });
    client.events.track({ key: 'c' });

    // Tick 1 (the ~1 ms kickoff): fold the first 2 (eqs cap), leave the 3rd buffered.
    await vi.advanceTimersByTimeAsync(5);
    let sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events.map((e) => e.key)).toEqual(['a', 'b']);

    // Tick 2 (next interval): fold the remainder.
    await vi.advanceTimersByTimeAsync(500);
    sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[1].payload.events.map((e) => e.key)).toEqual(['c']);
  });

  it('does NOT fold on the heartbeat when disableHeartbeatEventFold is set (legacy opt-out)', async () => {
    const client = createTestClient({ heartbeatMs: 500, disableHeartbeat: false, disableHeartbeatEventFold: true }).use(events());
    await client.ready;
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });

    await vi.advanceTimersByTimeAsync(600);

    // The core heartbeat must leave the buffer untouched; on the legacy path the
    // shim's own heartbeat owns folding.
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
    expect(client.snapshotQueues().eq.map((e) => e.key)).toEqual(['a', 'b']);
  });
});
