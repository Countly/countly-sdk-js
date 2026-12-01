import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('events plugin', () => {
  it('produces one /i with one events array on flush', async () => {
    const client = createTestClient({ maxEventBatchSize: 5 }).use(events());
    await client.flush();
    client.events.track({ key: 'login', count: 1 });
    client.events.track({ key: 'open_view', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/i',
      method: 'POST',
      payload: expect.objectContaining({
        app_key: 'TEST_KEY',
        device_id: expect.any(String),
        // The per-ms unique-timestamp guard makes same-frozen-tick
        // stamps strictly increase (login < open_view < request), so the exact
        // frozen value no longer holds. This test asserts the one-/i-with-events
        // shape, not timestamp precision — accept any number; strict monotonicity
        // is locked by tests/unit/parity/builder-numeric-trunc-ms-ts.test.js.
        timestamp: expect.any(Number),
        sdk_name: 'countly-sdk-javascript',
        sdk_version: '__SDK_VERSION__',
        rr: 0,
        events: [
          // F1 added `id`/`peid` to formatEvent output — use objectContaining
          // so the test asserts the original fields without rejecting the
          // newly stamped metadata fields.
          expect.objectContaining({ key: 'login',     count: 1, timestamp: expect.any(Number), hour: expect.any(Number), dow: expect.any(Number) }),
          expect.objectContaining({ key: 'open_view', count: 1, timestamp: expect.any(Number), hour: expect.any(Number), dow: expect.any(Number) }),
        ],
      }),
    });
  });

  it('emits separate /i requests when threshold reached mid-stream', async () => {
    const client = createTestClient({ maxEventBatchSize: 2 }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });          // triggers batch
    client.events.track({ key: 'c' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.events.map(e => e.key)).toEqual(['a', 'b']);
    expect(sent[1].payload.events.map(e => e.key)).toEqual(['c']);
  });

  it('skips tracking when SBS gate cet=false', async () => {
    const client = createTestClient({ behaviorSettings: { c: { cet: false } } }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('blacklist drops matching keys', async () => {
    const client = createTestClient({ behaviorSettings: { c: { eb: ['blocked'] } } }).use(events());
    await client.flush();
    client.events.track({ key: 'blocked' });
    client.events.track({ key: 'kept' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.events.map(e => e.key)).toEqual(['kept']);
  });

  it('produces zero requests after removeConsent("events")', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['events'] }).use(events()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    client.removeConsent('events');
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });
    await client.flush();
    // Filter out the consent_to_send envelope — this test asserts
    // that the events plugin itself emits nothing after consent is removed.
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips tracking when SBS gate tracking=false', async () => {
    const client = createTestClient({ behaviorSettings: { c: { tracking: false } } }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('whitelist allows listed keys and drops the rest', async () => {
    const client = createTestClient({ behaviorSettings: { c: { ew: ['allowed'] } } }).use(events());
    await client.flush();
    client.events.track({ key: 'allowed' });
    client.events.track({ key: 'denied' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events.map(e => e.key)).toEqual(['allowed']);
  });

  it('eb never filters the SDK\'s internal [CLY]_ events', async () => {
    const { views } = await import('../../../src/plugins/views/index.js');
    const client = createTestClient({ behaviorSettings: { c: { eb: ['[CLY]_view', 'dropped'], sb: ['name'] } } })
      .use(events()).use(views());
    await client.flush();
    client.views.track('Home');
    client.events.track({ key: 'dropped' });
    client.events.track({ key: 'kept', segmentation: { name: 'x', other: 1 } });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const evs = sent.flatMap(r => r.payload.events || []);
    expect(evs.map(e => e.key)).toEqual(['[CLY]_view', 'kept']);
    expect(evs[0].segmentation.name).toBe('Home');
    expect(evs[1].segmentation).toEqual({ other: 1 });
  });

  it('blacklist wins over whitelist at the chokepoint (legacy precedence)', async () => {
    const client = createTestClient({ behaviorSettings: { c: { eb: ['blocked'], ew: ['only'] } } }).use(events());
    await client.flush();
    client.events.track({ key: 'blocked' });  // dropped (blacklist)
    client.events.track({ key: 'other' });    // NOT in eb → admitted (whitelist ignored when eb set)
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.events.map(e => e.key)).toEqual(['other']);
  });

  it('push-flush threshold honors a server-pushed eqs (not the static config)', async () => {
    // cfg.maxEventBatchSize defaults to 100; a bootstrap eqs of 2 must drive the
    // push-time auto-flush. Mirrors the existing maxEventBatchSize:2 split test,
    // but proves the LIVE SBS value (not the static config) sets the threshold.
    const client = createTestClient({ behaviorSettings: { c: { eqs: 2 } } }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });   // buffer hits eqs=2 → folds [a,b] into the request queue
    client.events.track({ key: 'c' });
    await client.flush();                 // folds [c] and drains both envelopes to the transport
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[0].payload.events.map(e => e.key)).toEqual(['a', 'b']);
    expect(sent[1].payload.events.map(e => e.key)).toEqual(['c']);
  });

  // F2: timed events — startEvent / endEvent produce a dur (seconds);
  // cancelEvent drops the pending timer; endEvent without start no-ops.
  it('startEvent + endEvent emits the event with `dur` (seconds)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(events());
    await client.flush();

    client.events.startEvent('purchase', { segmentation: { tier: 'gold' } });
    vi.setSystemTime(1716800000000 + 7500);                // +7.5s
    client.events.endEvent({ key: 'purchase', count: 2, segmentation: { sku: 'X' } });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('purchase');
    expect(ev.dur).toBe(7);   // dur floored to integer seconds (legacy parity)
    expect(ev.count).toBe(2);
    // segmentation merges: tier from start + sku from end (end wins on overlap).
    expect(ev.segmentation).toMatchObject({ tier: 'gold', sku: 'X' });
  });

  it('cancelEvent drops the pending timer without emitting', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    client.events.startEvent('purchase');
    expect(client.events._hasTimer('purchase')).toBe(true);
    expect(client.events.cancelEvent('purchase')).toBe(true);
    expect(client.events._hasTimer('purchase')).toBe(false);
    // endEvent now no-ops (no matching timer).
    client.events.endEvent({ key: 'purchase' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('endEvent without a matching startEvent is a no-op', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    client.events.endEvent({ key: 'never_started' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  // ── Per-internal-key consent gating ───────────────
  // Each internal [CLY]_* key is gated by ITS feature bucket; custom keys
  // by 'events'. Tests run against a requireConsent:true client.

  it('track: [CLY]_view lands with views consent but not with events consent', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('views');
    client.events.track({ key: '[CLY]_view', count: 1 });
    client.events.track({ key: 'custom', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_view');
    expect(keys).not.toContain('custom');
  });

  it('track: custom key lands with events consent but [CLY]_view does NOT', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('events');
    client.events.track({ key: 'custom', count: 1 });
    client.events.track({ key: '[CLY]_view', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('custom');
    expect(keys).not.toContain('[CLY]_view');
  });

  it('track: [CLY]_action allowed by clicks consent alone', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('clicks');
    client.events.track({ key: '[CLY]_action', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_action');
  });

  it('track: [CLY]_action allowed by scrolls consent alone', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('scrolls');
    client.events.track({ key: '[CLY]_action', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_action');
  });

  it('track: [CLY]_nps and [CLY]_survey gated by feedback consent', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('feedback');
    client.events.track({ key: '[CLY]_nps', count: 1 });
    client.events.track({ key: '[CLY]_survey', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_nps');
    expect(keys).toContain('[CLY]_survey');
  });

  it('track: [CLY]_star_rating gated by star-rating consent', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('star-rating');
    client.events.track({ key: '[CLY]_star_rating', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_star_rating');
  });

  it('track: [CLY]_orientation gated by users consent', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('users');
    client.events.track({ key: '[CLY]_orientation', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_orientation');
  });

  it('track: requireConsent:false — all event keys land regardless of bucket', async () => {
    const client = createTestClient({ requireConsent: false }).use(events());
    await client.flush();
    const internalKeys = ['[CLY]_view', '[CLY]_nps', '[CLY]_survey', '[CLY]_star_rating',
      '[CLY]_orientation', '[CLY]_action'];
    for (const k of internalKeys) {
      client.events.track({ key: k, count: 1 });
    }
    client.events.track({ key: 'custom', count: 1 });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    for (const k of [...internalKeys, 'custom']) {
      expect(keys).toContain(k);
    }
  });

  it('endEvent: custom key start/end gated by events consent', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('events');
    client.events.startEvent('my_custom');
    vi.setSystemTime(1716800000000 + 2000);
    client.events.endEvent({ key: 'my_custom' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('my_custom');
  });

  it('endEvent: custom key blocked when only views consent given', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.flush();
    client.giveConsent('views');
    client.events.startEvent('my_custom');
    vi.setSystemTime(1716800000000 + 2000);
    client.events.endEvent({ key: 'my_custom' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(0);
  });

  // F1: every emitted event carries a stable per-event `id`, and consecutive
  // events chain via `peid` (previous event id).
  it('stamps id on every emitted event and chains peid', async () => {
    const client = createTestClient({ maxEventBatchSize: 5 }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    client.events.track({ key: 'b' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const evs = sent[0].payload.events;
    expect(evs).toHaveLength(2);
    expect(evs[0].id).toEqual(expect.any(String));
    expect(evs[1].id).toEqual(expect.any(String));
    expect(evs[1].peid).toBe(evs[0].id);
  });
});

// Event-recording parity fixes vs countly-sdk-js.
describe('events plugin — legacy parity fixes', () => {
  const keysOf = (client) => inspectRequests(client.config.transport).sent
    .flatMap(r => (r.payload.events ?? []).map(e => e.key));

  // #1 — legacy #add_cly_events rejects an event with no key.
  it('drops an event with a missing or empty key', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    client.events.track({ key: 'ok1' });
    client.events.track({});                       // no key
    client.events.track({ key: '' });              // empty key
    client.events.track({ key: 'ok2' });
    await client.flush();
    expect(keysOf(client)).toEqual(['ok1', 'ok2']);
  });

  // #4 — legacy coerces a falsy count to 1.
  it('coerces a falsy count (0) to 1 on the wire', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    client.events.track({ key: 'z', count: 0 });
    await client.flush();
    const ev = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).find(e => e.key === 'z');
    expect(ev.count).toBe(1);
  });

  // #2 — dur uses floored-seconds endpoints, not floor(deltaMs).
  it('endEvent dur floors each endpoint to seconds (off-by-one across a second boundary)', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    vi.setSystemTime(new Date(1716800000900));     // 900ms into the second
    client.events.startEvent('t');
    vi.setSystemTime(new Date(1716800001100));     // +200ms, crosses the whole-second tick
    client.events.endEvent({ key: 't' });
    await client.flush();
    const ev = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).find(e => e.key === 't');
    expect(ev.dur).toBe(1);                         // floor(1716800001) - floor(1716800000) = 1
  });

  // #3 — a duplicate startEvent keeps the ORIGINAL timer (first-write-wins).
  it('a duplicate startEvent is ignored; dur measures from the first start', async () => {
    const client = createTestClient().use(events());
    await client.flush();
    vi.setSystemTime(new Date(1716800000000));
    client.events.startEvent('t');                 // original
    vi.setSystemTime(new Date(1716800003000));     // +3s
    client.events.startEvent('t');                 // duplicate — must be ignored
    vi.setSystemTime(new Date(1716800010000));     // +10s from the original
    client.events.endEvent({ key: 't' });
    await client.flush();
    const ev = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).find(e => e.key === 't');
    expect(ev.dur).toBe(10);                        // from the ORIGINAL start, not the duplicate
  });

  // #5 — an eb-dropped event must NOT advance the peid chain: the next surviving
  // event's peid points at the last SENT event, not the dropped one.
  it('an eb-dropped event does not advance the peid chain', async () => {
    const client = createTestClient({ behaviorSettings: { c: { eb: ['blocked'] } } }).use(events());
    await client.flush();
    client.events.track({ key: 'a' });
    client.events.track({ key: 'blocked' });       // eb-dropped
    client.events.track({ key: 'c' });
    await client.flush();
    const evs = inspectRequests(client.config.transport).sent.flatMap(r => r.payload.events);
    expect(evs.map(e => e.key)).toEqual(['a', 'c']);
    const a = evs.find(e => e.key === 'a');
    const c = evs.find(e => e.key === 'c');
    expect(c.peid).toBe(a.id);                      // chains to 'a', not the dropped 'blocked'
  });
});
