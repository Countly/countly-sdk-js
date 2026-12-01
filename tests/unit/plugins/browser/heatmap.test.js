import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { heatmap } from '../../../../src/plugins/browser/heatmap/index.js';
import { views } from '../../../../src/plugins/views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('browser/heatmap plugin', () => {
  it('recordClick / recordScroll emit [CLY]_action events with view + coords + doc dims', async () => {
    // happy-dom default pathname is '/'
    const client = createTestClient().use(events()).use(heatmap());
    await client.flush();

    client.heatmap.recordClick(120, 240, 'BUTTON');
    client.heatmap.recordScroll(1200);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const evs = sent[0].payload.events;
    expect(evs).toHaveLength(2);
    expect(evs[0]).toMatchObject({
      key: '[CLY]_action',
      segmentation: {
        type: 'click', x: 120, y: 240, target: 'BUTTON',
        width: expect.any(Number), height: expect.any(Number),
        view: '/', domain: window.location.hostname,
      },
    });
    expect(evs[1]).toMatchObject({
      key: '[CLY]_action',
      segmentation: {
        type: 'scroll', y: 1200,
        width: expect.any(Number), height: expect.any(Number),
        view: '/', domain: window.location.hostname,
      },
    });
  });

  it('setEnabled(false) gates emission at runtime', async () => {
    window.location.pathname = '/';
    const client = createTestClient().use(events()).use(heatmap());
    await client.flush();

    client.heatmap.setEnabled(false);
    client.heatmap.recordClick(1, 1);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);

    client.heatmap.setEnabled(true);
    client.heatmap.recordClick(2, 2);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].segmentation).toMatchObject({ x: 2, y: 2 });
  });

  // Legacy heatmap parity fixes (vs countly-sdk-js).
  it('recordScroll requires the scrolls consent bucket; recordClick requires clicks', async () => {
    const client = createTestClient({ requireConsent: true }).use(events()).use(heatmap());
    await client.flush();

    client.giveConsent('scrolls');            // scroll allowed, click NOT
    client.heatmap.recordClick(1, 1);
    client.heatmap.recordScroll(100);
    await client.flush();

    let evs = inspectRequests(client.config.transport).sent.flatMap(r => r.payload.events);
    expect(evs.filter(e => e.segmentation?.type === 'click')).toHaveLength(0);
    expect(evs.filter(e => e.segmentation?.type === 'scroll')).toHaveLength(1);

    client.giveConsent('clicks');             // now clicks allowed too
    client.heatmap.recordClick(2, 2);
    await client.flush();
    evs = inspectRequests(client.config.transport).sent.flatMap(r => r.payload.events);
    expect(evs.filter(e => e.segmentation?.type === 'click')).toHaveLength(1);
  });

  it('recordClick/recordScroll carry cvid tied to the current view', async () => {
    const client = createTestClient().use(events()).use(views()).use(heatmap());
    await client.ready;

    const id = client.views.startAutoStoppedView('A');
    client.heatmap.recordClick(1, 1);
    client.heatmap.recordScroll(100);
    await client.flush();

    const actions = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events)
      .filter(e => e.key === '[CLY]_action');
    expect(actions).toHaveLength(2);
    for (const a of actions) expect(a.cvid).toBe(id);
  });
});
