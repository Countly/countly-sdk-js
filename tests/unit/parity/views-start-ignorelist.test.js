import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { isExternalReferrer } from '../../../src/legacy/utm-referrer.js';

const viewEvents = (client) =>
  inspectRequests(client.config.transport).sent
    .flatMap(r => r.payload.events ?? [])
    .filter(e => e.key === '[CLY]_view');

describe('(c) — views start:1 legacy semantics', () => {
  beforeEach(() => freezeTime(1716800000000)); // system time = 1716800000 s
  afterEach(() => vi.useRealTimers());

  // Fallback branch (no sessionCookie opt, no external referrer in happy-dom):
  // first emit per client gets start:1, subsequent ones don't. This is the
  // existing-behaviour guarantee — it must keep passing.
  it('no session: no view gets the start flag (guide § View Tracking, First View Flag)', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/first');
    client.views.track('/second');
    await client.flush();
    const evs = viewEvents(client).filter(e => e.dur === undefined);
    expect(evs.map(e => e.segmentation.start)).toEqual([undefined, undefined]);
  });

  // Session-cookie mode, view tracked BEFORE a session began, cookie MISSING /
  // expired → legacy sets start:1.
  it('a view before any session has no start flag', async () => {
    const client = createTestClient({ initialSessionExpiry: NaN })
      .use(events()).use(views({ sessionCookie: true }));
    await client.flush();
    client.views.track('/landing');
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.start).toBeUndefined();
  });

  // Session-cookie mode, view tracked BEFORE a session began, cookie FRESH
  // (initialSessionExpiry in the future) → legacy resumes a live session, so
  // NO start:1 (guard fails when expire > now).
  it('cookie mode, live cookie, view-before-session → no start:1', async () => {
    const client = createTestClient({ initialSessionExpiry: 1716800000 + 600 })
      .use(events()).use(views({ sessionCookie: true }));
    await client.flush();
    client.views.track('/resumed');
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.start).toBeUndefined();
  });

  // isExternalReferrer host comparison: empty/undefined and
  // same-host referrers are NOT external; a different host IS. This is the
  // unit guard for the no-cookie referrer branch (document.referrer is '' in
  // happy-dom, so the wire-level branch cannot be exercised here).
  it('isExternalReferrer matches legacy host comparison', () => {
    expect(isExternalReferrer('')).toBe(false);
    expect(isExternalReferrer(undefined)).toBe(false);
    expect(isExternalReferrer(`https://${window.location.hostname}/x`)).toBe(false);
    expect(isExternalReferrer('https://some-other-host.example/path')).toBe(true);
  });
});

describe('(d) — shim track_pageview ignoreList', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const buildViewClient = (init) => createTestClient(init).use(events()).use(views());

  // NOTE: Countly.init() returns the legacy facade, a prototype view over the
  // core client, so track_pageview / flush / config.transport all resolve on
  // the returned object itself.
  it('skips a page matching a RegExp ignoreList entry', async () => {
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    client.track_pageview('/admin/secret', [/admin/]);
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(0);
  });

  it('tracks a page that does not match any ignoreList entry', async () => {
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    client.track_pageview('/public/home', [/admin/]);
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.name).toBe('/public/home');
  });

  it('array-first arg is treated as the ignoreList; page falls back to default', async () => {
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    // window.location.pathname in happy-dom is '/' — does not match /admin/,
    // so the view is tracked under the default name.
    client.track_pageview([/admin/]);
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.name).toBe(window.location.pathname);
  });

  it('track_view forwards its ignoreList to track_pageview', async () => {
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    client.track_view('/admin/dash', [/admin/]);
    await client.flush();
    const evs = viewEvents(client);
    expect(evs).toHaveLength(0);
  });
});
