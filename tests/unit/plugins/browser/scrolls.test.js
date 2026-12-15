import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { scrolls } from '../../../../src/plugins/browser/scrolls/index.js';
import { views } from '../../../../src/plugins/views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

async function settle(client) {
  await client.flush();
}

describe('browser scrolls plugin', () => {
  it('emits a [CLY]_action scroll event on pagehide', async () => {
    const client = createTestClient().use(events()).use(scrolls());
    await settle(client);

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key: '[CLY]_action',
      count: 1,
      segmentation: expect.objectContaining({
        type: 'scroll',
        y: expect.any(Number),
      }),
    });
  });

  it('stops emitting after destroy', async () => {
    const client = createTestClient().use(events()).use(scrolls());
    await settle(client);

    await client.destroy();

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));

    // Listener removed: no scroll-event request added after destroy.
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('respects events consent gate (no consent → no request)', async () => {
    const client = createTestClient({ requireConsent: true })
      .use(events())
      .use(scrolls());
    await settle(client);

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});

describe('browser scrolls plugin — per-view flush', () => {
  it('flushes a scroll on VIEW_ENDED, tied to the closing view via cvid, before the close', async () => {
    const client = createTestClient().use(events()).use(views()).use(scrolls());
    await client.ready;

    const idA = client.views.startAutoStoppedView('A');
    window.dispatchEvent(new Event('scroll'));
    client.views.startAutoStoppedView('B');     // closes A: [scroll(cvid=A), close A, open B]
    await client.flush();

    const evs = inspectRequests(client.config.transport).sent.flatMap(r => r.payload.events);
    // open A, scroll, close A, open B
    expect(evs.map(e => e.key + (e.segmentation?.type ? ':' + e.segmentation.type : '')))
      .toEqual(['[CLY]_view', '[CLY]_action:scroll', '[CLY]_view', '[CLY]_view']);

    const scroll = evs.find(e => e.key === '[CLY]_action');
    expect(scroll.cvid).toBe(idA);              // tied to the outgoing view
    expect(scroll.segmentation.y).toEqual(expect.any(Number));
  });

  it('still flushes exactly once on pagehide after view-change flushes', async () => {
    const client = createTestClient().use(events()).use(views()).use(scrolls());
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.views.startAutoStoppedView('B');     // one view-change scroll flush
    window.dispatchEvent(new Event('pagehide')); // one terminal flush
    window.dispatchEvent(new Event('pagehide')); // must NOT double
    await client.flush();

    const scrolls_ = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).filter(e => e.key === '[CLY]_action');
    expect(scrolls_).toHaveLength(2);           // one on view-change, one on pagehide
  });
});

describe('browser scrolls plugin — autoAttach + track(parent)', () => {
  it('autoAttach:false does NOT flush a scroll on pagehide until track() runs', async () => {
    const client = createTestClient().use(events()).use(scrolls({ autoAttach: false }));
    await settle(client);

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('track() then pagehide flushes one [CLY]_action scroll', async () => {
    const client = createTestClient().use(events()).use(scrolls({ autoAttach: false }));
    await settle(client);

    client.scrolls.track();
    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].key).toBe('[CLY]_action');
    expect(sent[0].payload.events[0].segmentation.type).toBe('scroll');
  });

  it('autoAttach:false does NOT flush on VIEW_ENDED until track() runs', async () => {
    const client = createTestClient().use(events()).use(views()).use(scrolls({ autoAttach: false }));
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.views.startAutoStoppedView('B');     // closes A — but scrolls not tracking yet
    await client.flush();

    const scrollEvents = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).filter(e => e.key === '[CLY]_action');
    expect(scrollEvents).toHaveLength(0);
  });

  it('honors a configured getViewUrl override for the scroll view segment (legacy getConfig getViewUrl)', async () => {
    const client = createTestClient({ getViewUrl: () => '/spa/route' }).use(events()).use(scrolls());
    await settle(client);

    window.dispatchEvent(new Event('scroll'));
    window.dispatchEvent(new Event('pagehide'));
    await client.flush();

    const seg = inspectRequests(client.config.transport).sent[0].payload.events[0].segmentation;
    expect(seg.view).toBe('/spa/route');
  });

  it('records a single-page app scroll under the address and size of the page that was scrolled, after the app moved on', async () => {
    let route = '/tall-page';
    const html = document.documentElement;
    Object.defineProperty(html, 'scrollHeight', { configurable: true, get: () => 4000 });
    try {
      const client = createTestClient({ getViewUrl: () => route }).use(events()).use(views()).use(scrolls());
      await client.ready;

      client.views.startAutoStoppedView('A');
      window.dispatchEvent(new Event('scroll'));
      // the router changes the address and shows the next page before the app records its view
      route = '/short-page';
      Object.defineProperty(html, 'scrollHeight', { configurable: true, get: () => 500 });
      client.views.startAutoStoppedView('B');
      await client.flush();

      const scroll = inspectRequests(client.config.transport).sent
        .flatMap(r => r.payload.events).find(e => e.key === '[CLY]_action');
      expect(scroll.segmentation.view).toBe('/tall-page');
      expect(scroll.segmentation.height).toBe(4000);
    } finally {
      delete html.scrollHeight;
    }
  });

  it('does NOT double-flush when a view closes during unload (terminal flush owns the final scroll)', async () => {
    // Repro of the legacy heatmaps multi-page regression: track_sessions ends the
    // session on unload → view-close → VIEW_ENDED. Without the unloading guard,
    // flushOnViewChange would emit a SECOND scroll alongside the terminal unload flush.
    const client = createTestClient().use(events()).use(views()).use(scrolls({ autoAttach: false }));
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.scrolls.track();
    window.dispatchEvent(new Event('pagehide')); // marks unloading + terminal flush
    client.views.stop();                          // closes A → VIEW_ENDED, but unloading → skipped
    await client.flush();

    const scrollEvents = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events).filter(e => e.key === '[CLY]_action');
    expect(scrollEvents).toHaveLength(1);         // only the terminal unload flush
  });
});
