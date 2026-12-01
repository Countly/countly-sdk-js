import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { clicks } from '../../../src/plugins/browser/clicks/index.js';
import { scrolls } from '../../../src/plugins/browser/scrolls/index.js';
import { heatmap } from '../../../src/plugins/browser/heatmap/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => {
  vi.useRealTimers();
  // The whitelist case forces pathname; reset to the happy-dom default so
  // later cases (and other suites) see '/'.
  window.location.pathname = '/';
});

// happy-dom: body/documentElement scroll/offset/client dims all default to 0,
// so getDocWidth()/getDocHeight() return 0 in unit tests. Assert the segment
// KEYS are present and numeric, and assert view/domain against the live
// window.location values rather than literals.

describe('clicks/scrolls/heatmap wire alignment', () => {
  it('clicks: [CLY]_action segments carry view (= pathname) + domain (= hostname) + numeric doc dims', async () => {
    window.location.pathname = '/products';
    const client = createTestClient().use(events()).use(clicks());
    await client.flush();

    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('[CLY]_action');
    expect(ev.segmentation).toMatchObject({
      type: 'click',
      x: expect.any(Number),
      y: expect.any(Number),
      width: expect.any(Number),
      height: expect.any(Number),
      view: '/products',
      domain: window.location.hostname,
    });
  });

  it('scrolls: [CLY]_action segments carry view + domain + numeric doc dims', async () => {
    window.location.pathname = '/checkout';
    const client = createTestClient().use(events()).use(scrolls());
    await client.flush();

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('[CLY]_action');
    expect(ev.segmentation).toMatchObject({
      type: 'scroll',
      y: expect.any(Number),
      width: expect.any(Number),
      height: expect.any(Number),
      view: '/checkout',
      domain: window.location.hostname,
    });
  });

  it('heatmap: recordClick emits [CLY]_action with the clicks-plugin click shape (view/domain/doc dims), keeping optional target', async () => {
    window.location.pathname = '/';
    const client = createTestClient().use(events()).use(heatmap());
    await client.flush();

    client.heatmap.recordClick(120, 240, 'BUTTON');
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('[CLY]_action');
    expect(ev.segmentation).toMatchObject({
      type: 'click',
      x: 120,
      y: 240,
      target: 'BUTTON',
      width: expect.any(Number),
      height: expect.any(Number),
      view: '/',
      domain: window.location.hostname,
    });
    // The legacy `[CLY]_heatmap` key and the `page` segment are gone.
    expect(ev.key).not.toBe('[CLY]_heatmap');
    expect(ev.segmentation).not.toHaveProperty('page');
  });

  it('heatmap: recordScroll takes an absolute px depth and emits [CLY]_action scroll (no maxYPct)', async () => {
    window.location.pathname = '/';
    const client = createTestClient().use(events()).use(heatmap());
    await client.flush();

    client.heatmap.recordScroll(1200);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const ev = sent[0].payload.events[0];
    expect(ev.key).toBe('[CLY]_action');
    expect(ev.segmentation).toMatchObject({
      type: 'scroll',
      y: 1200,
      width: expect.any(Number),
      height: expect.any(Number),
      view: '/',
      domain: window.location.hostname,
    });
    expect(ev.segmentation).not.toHaveProperty('maxYPct');
    expect(ev.segmentation).not.toHaveProperty('page');
  });
});
