import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events }   from '../../../src/plugins/events/index.js';
import { views }    from '../../../src/plugins/views/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const viewEvents = (client) =>
  inspectRequests(client.config.transport).sent
    .flatMap(r => r.payload.events ?? [])
    .filter(e => e.key === '[CLY]_view');

describe('spa-views pathname default + includeSearch + fire-on-change', () => {
  // (a) Default extractor: pathname ONLY (legacy Countly.getViewName parity).
  // happy-dom does NOT update window.location.pathname on a relative pushState,
  // so drive location.search/pathname through a stubbed `target` window whose
  // location we control directly.
  it('default extractor reports location.pathname only (no search string)', async () => {
    const fakeWin = {
      location: { pathname: '/dashboard', search: '?tab=overview', hostname: 'localhost' },
      history: { pushState() {}, replaceState() {} },
      addEventListener() {}, removeEventListener() {},
    };
    const client = createTestClient()
      .use(events()).use(views())
      .use(spaViews({ target: fakeWin, initialView: true }));
    await client.flush();

    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.name).toBe('/dashboard');
  });

  // (a) includeSearch: true restores the old pathname+search behaviour.
  it('includeSearch:true appends location.search to the default name', async () => {
    const fakeWin = {
      location: { pathname: '/dashboard', search: '?tab=overview', hostname: 'localhost' },
      history: { pushState() {}, replaceState() {} },
      addEventListener() {}, removeEventListener() {},
    };
    const client = createTestClient()
      .use(events()).use(views())
      .use(spaViews({ target: fakeWin, includeSearch: true, initialView: true }));
    await client.flush();

    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.name).toBe('/dashboard?tab=overview');
  });

  // (b) Route changes that keep the page address emit only ONE [CLY]_view,
  // once the code that changed the address has finished.
  it('suppresses a repeat emit when the page address did not change', async () => {
    const client = createTestClient()
      .use(events()).use(views())
      .use(spaViews({ nameExtractor: () => '/same-route' }));
    await client.flush();

    window.history.pushState({}, '', '/whatever-1');
    window.history.replaceState({}, '', '/whatever-2');
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();

    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.name).toBe('/same-route');
  });

  // (b) A genuine page change after a suppressed repeat still emits. Pages are
  // told apart by their address, which the app gives here with its name.
  it('emits again once the page address actually changes', async () => {
    let route = '/a';
    const client = createTestClient()
      .use(events()).use(views())
      .use(spaViews({ nameExtractor: () => route, urlExtractor: () => route }));
    await client.flush();

    window.history.pushState({}, '', '/x');   // resolves '/a' → emit
    await vi.advanceTimersByTimeAsync(0);
    window.history.pushState({}, '', '/x');   // still '/a' → suppressed
    await vi.advanceTimersByTimeAsync(0);
    route = '/b';
    window.history.pushState({}, '', '/y');   // resolves '/b' → emit
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();

    const names = viewEvents(client).filter(e => e.dur === undefined).map(e => e.segmentation.name);
    expect(names).toEqual(['/a', '/b']);
    expect(viewEvents(client).filter(e => e.dur !== undefined).map(e => e.segmentation.name)).toEqual(['/a']);
  });
});
