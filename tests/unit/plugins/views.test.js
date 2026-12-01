import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { utm } from '../../../src/plugins/utm/index.js';
import { BusEvent } from '../../../src/core/constants.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('views plugin', () => {
  it('track(name) emits a [CLY]_view event with name + visit:1 segmentation', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/dashboard');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key:          '[CLY]_view',
      count:        1,
      segmentation: { name: '/dashboard', visit: 1 },
    });
  });

  it('track(name, segments) merges extra segments alongside name + visit:1', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/foo', { source: 'menu' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[0].payload.events[0].segmentation).toMatchObject({
      name:   '/foo',
      source: 'menu',
      visit:  1,
    });
  });

  // Open-view UTM/referrer enrichment (relocated from the legacy shim's
  // track_pageview into the views plugin; view_utm_referrer parity).
  it('enriches the open view segmentation with fresh UTM tags (utm_<tag>) when the utm plugin is present', async () => {
    const client = createTestClient({ getSearchQuery: () => '?utm_source=hehe' })
      .use(events()).use(users()).use(utm({ tags: undefined })).use(views());
    await client.flush();
    client.views.track('/landing');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const viewEvent = sent.flatMap(r => r.payload.events || []).find(e => e.key === '[CLY]_view');
    expect(viewEvent.segmentation.utm_source).toBe('hehe');
  });

  it('adds no utm_/referrer keys to the open view when the utm plugin is absent (no-op)', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/plain');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const viewEvent = sent.flatMap(r => r.payload.events || []).find(e => e.key === '[CLY]_view');
    expect(Object.keys(viewEvent.segmentation).some(k => k.startsWith('utm_'))).toBe(false);
    expect(viewEvent.segmentation.referrer).toBeUndefined();
  });

  it('skips track() when views consent has been removed', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['views'] }).use(events()).use(views()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();
    await client.removeConsent('views');
    client.views.track('/secret');
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it('skips track() when SBS gate vt=false', async () => {
    const client = createTestClient({ behaviorSettings: { c: { vt: false } } }).use(events()).use(views());
    await client.flush();
    client.views.track('/blocked');
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('no-ops when events plugin is missing (requires unmet)', async () => {
    // NO events plugin — views.requires:['events'] is unmet.
    const client = createTestClient().use(views());
    await client.flush();
    expect(() => client.views.track('/x')).not.toThrow();
    expect(() => client.views.start('/y')).not.toThrow();
    expect(() => client.views.stop('/y')).not.toThrow();
    expect(() => client.views.stop()).not.toThrow();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('track starts auto-stopped views: starts carry visit:1, the next track ends the previous view with dur', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/dashboard');
    client.views.track('/page', { source: 'menu' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const viewEvents = sent.flatMap(r => r.payload.events ?? []).filter(e => e.key === '[CLY]_view');
    expect(viewEvents.map(e => [e.segmentation.name, e.segmentation.visit ?? null, e.dur !== undefined])).toEqual([
      ['/dashboard', 1, false], ['/dashboard', null, true], ['/page', 1, false],
    ]);
  });

  // F4a: addSegmentationToView merges segs into the close event.
  it('addSegmentationToView merges segs into the stop event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.start('home');
    client.views.addSegmentationToView('home', { user: 'admin' });
    client.views.addSegmentationToView('home', { source: 'menu' });
    vi.setSystemTime(1716800000000 + 1000);
    client.views.stop('home');
    await client.flush();
    const evs = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? [])
      .filter(e => e.key === '[CLY]_view');
    // Two events: open (no extra segs) + close (with extra segs).
    expect(evs).toHaveLength(2);
    expect(evs[1].dur).toBe(1);
    expect(evs[1].segmentation).toMatchObject({ name: 'home', user: 'admin', source: 'menu' });
    expect(evs[1].segmentation.visit).toBeUndefined();
  });

  it('addSegmentationToView returns false for unknown view', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    expect(client.views.addSegmentationToView('nope', { x: 1 })).toBe(false);
  });

  // F4b: each view gets a unique id; legacy chain: the
  // close REUSES the closing view's id (eventIdOverride) and carries the
  // closing view's PREDECESSOR as pvid ('' for the first view).
  it('start returns a view id; close reuses the id and carries the predecessor pvid', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    const viewId = client.views.start('/a');
    expect(viewId).toEqual(expect.any(String));
    vi.setSystemTime(1716800000000 + 1000);
    client.views.stop('/a');
    await client.flush();
    const evs = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? [])
      .filter(e => e.key === '[CLY]_view');
    expect(evs).toHaveLength(2);
    expect(evs[0].id).toBe(viewId);
    expect(evs[0].pvid).toBe('');
    expect(evs[1].id).toBe(viewId);
    expect(evs[1].pvid).toBe('');
  });

  // Guide § View Tracking, First View Flag: start:1 needs a running session.
  it('views recorded outside a session carry no start flag', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/first');
    client.views.track('/second');
    await client.flush();
    const evs = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? [])
      .filter(e => e.key === '[CLY]_view' && e.dur === undefined);
    expect(evs.map(e => e.segmentation.start)).toEqual([undefined, undefined]);
  });

  // legacy parity: EVERY view-open carries pvid —
  // '' for the first view (internal_limits asserts `eq[0].pvid === ""`),
  // the previous view's id for later ones (heatmaps asserts hasPvid=true
  // on SPA view changes).
  it('view-open pvid chain: "" for the first view, previous id after', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.track('/first');
    client.views.track('/second');
    await client.flush();
    const evs = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? [])
      .filter(e => e.key === '[CLY]_view' && e.dur === undefined);
    expect(evs).toHaveLength(2);
    expect(evs[0].pvid).toBe('');
    expect(evs[1].pvid).toBe(evs[0].id);
  });

  // F1 integration: during a view, custom events get cvid = viewId.
  it('events during an open view ship cvid = viewId', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    const viewId = client.views.start('/page');
    client.events.track({ key: 'click' });
    await client.flush();
    const click = inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? [])
      .find(e => e.key === 'click');
    expect(click.cvid).toBe(viewId);
  });

  it('stop emits dur without visit', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
    const client = createTestClient().use(events()).use(views());
    await client.flush();
    client.views.start('/timed');
    vi.setSystemTime(1716800000000 + 5000); // +5s
    client.views.stop('/timed');
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const viewEvents = sent.flatMap(r => r.payload.events ?? []).filter(e => e.key === '[CLY]_view');
    expect(viewEvents).toHaveLength(2);
    // Open emit: visit:1, no dur.
    expect(viewEvents[0].segmentation).toMatchObject({ name: '/timed', visit: 1 });
    expect(viewEvents[0].dur).toBeUndefined();
    // Close emit: dur, no visit.
    expect(viewEvents[1].dur).toBe(5);
    expect(viewEvents[1].segmentation).toEqual({ name: '/timed' });
    expect(viewEvents[1].segmentation.visit).toBeUndefined();
  });
});

describe('view open emit — legacy view/domain segments (internal_limits parity)', () => {
  it('stamps segmentation.view (page path) and .domain (hostname) on the open event; the app cannot override them', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;
    client.views.track('home');
    const evs = client.snapshotQueues().eq;
    const open = evs.find(e => e.key === '[CLY]_view');
    expect(typeof open.segmentation.view).toBe('string');     // happy-dom location.pathname
    expect(typeof open.segmentation.domain).toBe('string');
    client.views.track('second', { view: '/custom', domain: 'x.test' });
    const open2 = client.snapshotQueues().eq.filter(e => e.key === '[CLY]_view').at(-1);
    expect(open2.segmentation.view).toBe(open.segmentation.view);
    expect(open2.segmentation.domain).toBe(location.hostname);
  });
});

describe('views VIEW_ENDED bus event', () => {
  it('fires VIEW_ENDED with {name, viewId, dur} BEFORE the close event is queued', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;

    const seen = [];
    client.on(BusEvent.VIEW_ENDED, (p) => {
      // capture payload AND how many events were buffered at fire time
      seen.push({ ...p, eqLen: client.snapshotQueues().eq.length });
    });

    const id = client.views.start('home');           // open (1 buffered)
    client.views.stop('home');                        // close → must fire VIEW_ENDED first

    expect(seen).toHaveLength(1);
    expect(seen[0].name).toBe('home');
    expect(seen[0].viewId).toBe(id);
    expect(seen[0].dur).toEqual(expect.any(Number));
    // fired BEFORE the close was pushed: only the OPEN event was buffered yet.
    expect(seen[0].eqLen).toBe(1);
  });
});

describe('views.startAutoStoppedView', () => {
  // Helper: collect every emitted event in order from the flushed requests.
  const eventsOf = (client) =>
    inspectRequests(client.config.transport).sent.flatMap(r => r.payload.events);

  it('auto-closes the previous auto-stopped view, chaining pvid and reusing the open id', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;

    const idA = client.views.startAutoStoppedView('A');
    const idB = client.views.startAutoStoppedView('B');
    await client.flush();

    const evs = eventsOf(client);                 // [open A, close A, open B]
    expect(evs.map(e => e.key)).toEqual(['[CLY]_view', '[CLY]_view', '[CLY]_view']);

    const [openA, closeA, openB] = evs;
    expect(openA).toMatchObject({ id: idA, segmentation: { name: 'A', visit: 1 } });
    expect(openA.dur).toBeUndefined();
    expect(openA.pvid).toBe('');                  // first view: no predecessor

    expect(closeA).toMatchObject({ id: idA, segmentation: { name: 'A' } });
    expect(closeA.dur).toEqual(expect.any(Number));
    expect(closeA.segmentation.visit).toBeUndefined();
    expect(closeA.pvid).toBe('');                 // A's predecessor

    expect(openB).toMatchObject({ id: idB, segmentation: { name: 'B', visit: 1 } });
    expect(openB.pvid).toBe(idA);                 // chained to A
  });

  it('start() (a manual view) leaves the running auto-stopped view running', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.views.start('B');
    await client.flush();

    const keysAndDur = eventsOf(client).map(e => [e.segmentation?.name, e.dur !== undefined]);
    expect(keysAndDur).toEqual([['A', false], ['B', false]]);
  });

  it('track() (instantaneous) auto-stops a live auto-stopped view', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.views.track('B');                      // must close A first
    await client.flush();

    const names = eventsOf(client).map(e => e.segmentation?.name);
    expect(names).toEqual(['A', 'A', 'B']);       // open A, close A, (instantaneous) B
  });

  it('manual stop() of the auto-stopped view clears the slot (no double close)', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;

    client.views.startAutoStoppedView('A');
    client.views.stop('A');                       // closes A, clears slot
    client.views.startAutoStoppedView('B');       // must NOT try to re-close A
    await client.flush();

    const evs = eventsOf(client);                 // open A, close A, open B  (3 only)
    expect(evs).toHaveLength(3);
    expect(evs.map(e => e.segmentation?.name)).toEqual(['A', 'A', 'B']);
  });
});

describe('views auto-stopped view closes on session end (legacy end_session parity)', () => {
  const viewsOf = (client) =>
    inspectRequests(client.config.transport).sent
      .flatMap(r => r.payload.events ?? []).filter(e => e.key === '[CLY]_view');

  it('sessions.end() closes the current auto-stopped view (legacy #reportViewDuration)', async () => {
    const client = createTestClient().use(events()).use(views()).use(sessions());
    await client.ready;

    client.sessions.begin();
    const idA = client.views.startAutoStoppedView('A');
    client.sessions.end();                         // ends active session → closes A
    await client.flush();

    const vs = viewsOf(client);                    // open A, close A
    expect(vs.map(e => [e.segmentation?.name, e.dur !== undefined])).toEqual([['A', false], ['A', true]]);
    expect(vs[1].id).toBe(idA);                    // close reuses the open id
  });

  it('sessions.end() with NO session started does not close the view (legacy #sessionStarted gate)', async () => {
    const client = createTestClient().use(events()).use(views()).use(sessions());
    await client.ready;

    client.views.startAutoStoppedView('A');        // view open, but session never begun
    client.sessions.end();                         // started=false → no-op
    await client.flush();

    const vs = viewsOf(client);                    // only the open, no close
    expect(vs.map(e => e.segmentation?.name)).toEqual(['A']);
  });

  // The SESSION_ENDED close path must respect the
  // views consent / vt gate. If 'views' consent is revoked (or SBS vt:false)
  // while an auto-stopped view is open, ending the session must NOT emit a
  // [CLY]_view close carrying the view name + duration after withdrawal.
  it('closes the view once, when the views consent is revoked, and not again at session end', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['views', 'sessions'] })
      .use(events()).use(views()).use(sessions());
    await client.ready;

    client.sessions.begin();
    client.views.startAutoStoppedView('A');        // open emitted (views consent present)
    client.removeConsent('views');                 // withdraw views consent
    client.sessions.end();                         // ends session → would close A
    await client.flush();

    const closes = viewsOf(client).filter(e => e.dur !== undefined);
    expect(closes.map(e => e.segmentation.name)).toEqual(['A']);
  });
});
