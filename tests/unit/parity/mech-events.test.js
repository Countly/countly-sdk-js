import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1716800000000);
});
afterEach(() => vi.useRealTimers());

describe('events mechanical parity', () => {
  // Dur floored to integer seconds (legacy getTimestamp() floors both
  // endpoints, so the seconds delta is always an integer). A +7.5s delta must
  // emit dur === 7, not 7.5.
  it('item 1: timed-event dur is floored to integer seconds', async () => {
    const client = createTestClient().use(events());
    await client.flush();

    client.events.startEvent('purchase');
    vi.setSystemTime(1716800000000 + 7500);                // +7.5s
    client.events.endEvent({ key: 'purchase', count: 1 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('purchase');
    expect(ev.dur).toBe(7);
  });

  // Timer keys are truncated to maxKeyLength at start AND end, so a
  // long start-key paired with the truncated end-key resolves to the same
  // timer. maxKeyLength here is 8 (opts.maxKeyLength override). The long key
  // 'purchase_item' (13 chars) truncates to 'purchase' (8 chars).
  it('item 3: start(longKey)+end(truncatedKey) match; emitted key is truncated', async () => {
    const client = createTestClient().use(events({ maxKeyLength: 8 }));
    await client.flush();

    client.events.startEvent('purchase_item');             // truncates to 'purchase'
    vi.setSystemTime(1716800000000 + 3000);                // +3s
    client.events.endEvent({ key: 'purchase', count: 1 }); // already 8 chars
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('purchase');
    expect(keys).not.toContain('purchase_item');
    const ev = sent.flatMap(r => r.payload.events ?? []).find(e => e.key === 'purchase');
    expect(ev.dur).toBe(3);
  });

  // Symmetry: end(longKey) after start(longKey) also resolves — both
  // truncate to the same key — and the emitted key is truncated too.
  it('item 3: start(longKey)+end(longKey) resolve to the same truncated timer', async () => {
    const client = createTestClient().use(events({ maxKeyLength: 8 }));
    await client.flush();

    client.events.startEvent('purchase_item');
    vi.setSystemTime(1716800000000 + 2000);
    client.events.endEvent({ key: 'purchase_item', count: 1 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('purchase');
    expect(keys).not.toContain('purchase_item');
  });

  // Probe consistency: _hasTimer truncates too, so the shim's
  // duplicate-start / end-flush probes (which call _hasTimer with the raw key
  // BEFORE start/end) stay consistent for long keys.
  it('item 3: _hasTimer truncates the probe key', async () => {
    const client = createTestClient().use(events({ maxKeyLength: 8 }));
    await client.flush();

    client.events.startEvent('purchase_item');             // stored under 'purchase'
    expect(client.events._hasTimer('purchase_item')).toBe(true);  // raw key probe
    expect(client.events._hasTimer('purchase')).toBe(true);       // truncated key probe
    expect(client.events.cancelEvent('purchase_item')).toBe(true);
    expect(client.events._hasTimer('purchase')).toBe(false);
  });

  // Internal keys unaffected: [CLY]_* keys are NEVER truncated, even
  // when shorter than nothing — matches formatEvent / legacy #add_cly_events.
  it('item 3: internal [CLY]_* timer keys are not truncated', async () => {
    const client = createTestClient().use(events({ maxKeyLength: 4 }));
    await client.flush();

    client.events.startEvent('[CLY]_view');
    expect(client.events._hasTimer('[CLY]_view')).toBe(true);
    vi.setSystemTime(1716800000000 + 1000);
    client.events.endEvent({ key: '[CLY]_view', count: 1 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_view');
  });

  // Cet=false gates CUSTOM keys ONLY. An internal key WITH its feature
  // consent still lands even when cet=false; a custom key WITH events consent
  // is dropped by cet=false.
  it('item 4: cet=false drops custom keys but internal keys with consent still land', async () => {
    const client = createTestClient({
      requireConsent: true,
      behaviorSettings: { c: { cet: false } },
    }).use(events());
    await client.flush();
    client.giveConsent('views');                           // internal [CLY]_view bucket
    client.giveConsent('events');                          // custom-key bucket

    client.events.track({ key: '[CLY]_view', count: 1 });  // internal: cet must NOT gate
    client.events.track({ key: 'custom', count: 1 });      // custom: cet=false gates it
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const keys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
    expect(keys).toContain('[CLY]_view');
    expect(keys).not.toContain('custom');
  });

  // Tracking stays unconditional: tracking=false drops ALL keys,
  // including internal ones with consent — legacy #SCTrackingAll gates
  // everything.
  it('item 4: tracking=false still gates internal keys (unconditional)', async () => {
    const client = createTestClient({
      requireConsent: true,
      behaviorSettings: { c: { tracking: false } },
    }).use(events());
    await client.flush();
    client.giveConsent('views');

    client.events.track({ key: '[CLY]_view', count: 1 });
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(0);
  });
});
