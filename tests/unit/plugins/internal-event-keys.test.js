import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const queued = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq];
};

describe('a "[CLY]_" key that is not a known internal event is a custom event (guide § Events, Internal Events)', () => {
  it('its key is cut to the key length limit', async () => {
    const client = createTestClient({ testMode: true, maxKeyLength: 20 }).use(events());
    await client.ready;
    client.events.track({ key: `[CLY]_${'x'.repeat(40)}` });
    const [event] = queued(client);
    expect(event.key).toBe(`[CLY]_${'x'.repeat(14)}`);
  });

  it('it gets a peid and becomes the previous custom event', async () => {
    const client = createTestClient({ testMode: true }).use(events());
    await client.ready;
    client.events.track({ key: 'first' });
    client.events.track({ key: '[CLY]_unknown' });
    client.events.track({ key: 'third' });
    const [first, unknown, third] = queued(client);
    expect(unknown.peid).toBe(first.id);
    expect(third.peid).toBe(unknown.id);
  });

  it('the behavior settings event blocklist applies to it, but not to a known internal event', async () => {
    const client = createTestClient({ testMode: true, behaviorSettings: { c: { eb: ['[CLY]_unknown', '[CLY]_orientation'] } } }).use(events());
    await client.ready;
    client.events.track({ key: '[CLY]_unknown' });
    client.events.track({ key: '[CLY]_orientation', segmentation: { mode: 'portrait' } });
    expect(queued(client).map((e) => e.key)).toEqual(['[CLY]_orientation']);
  });

  it('a known internal event keeps its key whatever the key length limit', async () => {
    const client = createTestClient({ testMode: true, maxKeyLength: 5 }).use(events());
    await client.ready;
    client.events.track({ key: '[CLY]_orientation', segmentation: { mode: 'portrait' } });
    const [event] = queued(client);
    expect(event.key).toBe('[CLY]_orientation');
    expect(event).not.toHaveProperty('peid');
  });
});

describe('content page events are internal events of the content feature (guide § Events, Internal Events)', () => {
  it('[CLY]_content_shown keeps its key and segmentation, gets no peid and ignores the custom event filters', async () => {
    const client = createTestClient({ testMode: true, maxKeyLength: 5, behaviorSettings: { c: { eb: ['[CLY]_content_shown'], cet: false } } }).use(events());
    await client.ready;
    client.events.track({ key: '[CLY]_content_shown', segmentation: { content_id: 'c1' } }, { recordedBySdk: true });
    client.events.track({ key: '[CLY]_content_interacted', segmentation: { content_id: 'c1', action: 'click' } }, { recordedBySdk: true });
    const [shown, interacted] = queued(client);
    expect(shown.key).toBe('[CLY]_content_shown');
    expect(shown.segmentation).toEqual({ content_id: 'c1' });
    expect(shown).not.toHaveProperty('peid');
    expect(interacted.key).toBe('[CLY]_content_interacted');
    expect(interacted).not.toHaveProperty('peid');
  });
});
