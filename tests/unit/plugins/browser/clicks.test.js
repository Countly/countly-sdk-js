import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { clicks } from '../../../../src/plugins/browser/clicks/index.js';
import { views } from '../../../../src/plugins/views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

async function settle(client) {
  // Give the async-bootstrap a tick to install plugins.
  await client.flush();
}

describe('browser clicks plugin', () => {
  it('emits a [CLY]_action click event when document is clicked', async () => {
    const client = createTestClient().use(events()).use(clicks());
    await settle(client);

    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key: '[CLY]_action',
      count: 1,
      segmentation: expect.objectContaining({
        type: 'click',
        x: expect.any(Number),
        y: expect.any(Number),
      }),
    });
  });

  it('stops emitting after destroy', async () => {
    const client = createTestClient().use(events()).use(clicks());
    await settle(client);

    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();
    const before = inspectRequests(client.config.transport).sent.length;
    expect(before).toBe(1);

    await client.destroy();
    document.dispatchEvent(new Event('click', { bubbles: true }));

    // No new requests after destroy (note: client is torn down; transport
    // would also reject — we assert the listener was removed by checking the
    // request count didn't grow before destroy was called.)
    expect(inspectRequests(client.config.transport).sent.length).toBe(before);
  });

  it('respects clicks consent gate (no consent → no request)', async () => {
    const client = createTestClient({ requireConsent: true })
      .use(events())
      .use(clicks());
    await settle(client);

    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  // — 1-second cooldown between consecutive clicks on
  // the SAME element to suppress double-click noise.
  it('suppresses a second click on the same element within 1000 ms', async () => {
    const client = createTestClient().use(events()).use(clicks());
    await settle(client);

    const btn = document.createElement('button');
    document.body.appendChild(btn);

    // First click at t=0.
    btn.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(1);

    // Second click 500 ms later — within cooldown — should be suppressed.
    vi.setSystemTime(new Date(1716800000500));
    btn.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(1);
  });

  it('does NOT suppress when the second click is >= 1000 ms later', async () => {
    const client = createTestClient().use(events()).use(clicks());
    await settle(client);

    const btn = document.createElement('button');
    document.body.appendChild(btn);

    btn.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(1);

    vi.setSystemTime(new Date(1716800001500));   // +1.5s
    btn.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(2);
  });
});

describe('browser clicks plugin — autoAttach + track(parent)', () => {
  // Dispatch a bubbling click carrying pageX/pageY (the runtime track() path
  // requires them, mirroring legacy heatmaps.js).
  const clickAt = (el, x, y) => {
    const ev = new MouseEvent('click', { bubbles: true, clientX: x, clientY: y });
    try {
      Object.defineProperty(ev, 'pageX', { value: x, configurable: true });
      Object.defineProperty(ev, 'pageY', { value: y, configurable: true });
    } catch { /* read-only in some envs — getPageCoord falls back to clientX/Y */ }
    el.dispatchEvent(ev);
  };

  it('autoAttach:false does NOT auto-emit on click', async () => {
    const client = createTestClient().use(events()).use(clicks({ autoAttach: false }));
    await client.flush();
    clickAt(document.body, 5, 7);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('track(parent) emits a [CLY]_action click with NO target segment', async () => {
    const client = createTestClient().use(events()).use(clicks({ autoAttach: false }));
    await client.flush();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const child = document.createElement('button');
    parent.appendChild(child);

    client.clicks.track(parent);
    clickAt(child, 5, 7);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    const ev = sent[0].payload.events[0];
    const seg = ev.segmentation;
    expect(ev.key).toBe('[CLY]_action');
    expect(seg.type).toBe('click');
    expect(seg).not.toHaveProperty('target');
    expect(seg.view).toBeDefined();
    expect(seg.domain).toBeDefined();
  });

  it('track(parent) restricts to clicks bubbling within parent', async () => {
    const client = createTestClient().use(events()).use(clicks({ autoAttach: false }));
    await client.flush();
    const parent = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(parent, outside);

    client.clicks.track(parent);
    clickAt(outside, 1, 1);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('track(parent) uses a GLOBAL 1s debounce (second click on a DIFFERENT child suppressed within 1s)', async () => {
    const client = createTestClient().use(events()).use(clicks({ autoAttach: false }));
    await client.flush();
    const parent = document.createElement('div');
    const a = document.createElement('button');
    const b = document.createElement('button');
    parent.append(a, b);
    document.body.appendChild(parent);

    client.clicks.track(parent);
    clickAt(a, 2, 2);
    clickAt(b, 3, 3);
    await client.flush();
    // Global debounce: the second click (different element, <1s later) is dropped.
    expect(inspectRequests(client.config.transport).sent[0].payload.events).toHaveLength(1);
  });
});

// Heatmap parity fixes (vs countly-sdk-js): cvid attribution, getViewUrl
// override, and getPageCoord scroll-offset correction on the auto path.
describe('browser clicks plugin — legacy heatmap parity', () => {
  it('click [CLY]_action carries cvid tied to the current view', async () => {
    const client = createTestClient().use(events()).use(views()).use(clicks());
    await client.ready;

    const id = client.views.startAutoStoppedView('A');
    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();

    const click = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events)
      .find(e => e.key === '[CLY]_action' && e.segmentation?.type === 'click');
    expect(click, 'click action').toBeTruthy();
    expect(click.cvid).toBe(id);
  });

  it('honors a configured getViewUrl override for the click view segment (legacy getConfig getViewUrl)', async () => {
    const client = createTestClient({ getViewUrl: () => '/custom-route' })
      .use(events()).use(clicks());
    await client.flush();

    document.dispatchEvent(new Event('click', { bubbles: true }));
    await client.flush();

    const seg = inspectRequests(client.config.transport).sent[0].payload.events[0].segmentation;
    expect(seg.view).toBe('/custom-route');
  });

  it('auto-attach applies getPageCoord scroll-offset correction when pageX is absent (legacy Utils.js get_page_coord)', async () => {
    const client = createTestClient().use(events()).use(clicks());
    await client.flush();

    // Scrolled document; the click carries clientX/Y but NO pageX/Y (older
    // browsers) — legacy get_page_coord adds the scroll offset. (happy-dom's
    // MouseEvent defines pageX/Y as 0, so we use a bare Event to leave them
    // genuinely undefined, matching the old-browser case getPageCoord targets.)
    Object.defineProperty(document.documentElement, 'scrollTop',  { configurable: true, value: 100 });
    Object.defineProperty(document.documentElement, 'scrollLeft', { configurable: true, value: 20 });
    const ev = new Event('click', { bubbles: true });
    Object.defineProperty(ev, 'clientX', { configurable: true, value: 5 });
    Object.defineProperty(ev, 'clientY', { configurable: true, value: 7 });
    document.body.dispatchEvent(ev);
    await client.flush();

    const seg = inspectRequests(client.config.transport).sent[0].payload.events[0].segmentation;
    expect(seg.x).toBe(25);   // 5 + scrollLeft 20
    expect(seg.y).toBe(107);  // 7 + scrollTop 100
  });
});
