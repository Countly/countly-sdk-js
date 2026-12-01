import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';

const NOW = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => vi.useRealTimers());

const build = (cfg = {}, extra = []) => {
  const logs = [];
  let client = createTestClient({ testMode: true, testModeEq: true, logger: (msg, level) => logs.push([level, msg]), ...cfg }).use(events()).use(views());
  for (const plugin of extra) client = client.use(plugin);
  return { client, logs };
};
const viewEvents = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq].filter((e) => e.key === '[CLY]_view');
};
const starts = (client) => viewEvents(client).filter((e) => e.dur === undefined);
const ends = (client) => viewEvents(client).filter((e) => e.dur !== undefined);
const warned = (logs, re) => logs.some(([level, msg]) => level === 'warn' && re.test(msg));

const fakeWindow = (pathname = '/home') => {
  const win = {
    location: { pathname, search: '', hostname: 'localhost' },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {}, removeEventListener() {},
  };
  return win;
};

describe('views are identified by their ID (guide § View Tracking)', () => {
  it('two views with the same name are stopped one by one', async () => {
    const { client } = build();
    await client.ready;
    const first = client.views.start('Same');
    const second = client.views.start('Same');
    vi.advanceTimersByTime(2000);
    client.views.stopViewWithID(first);
    vi.advanceTimersByTime(1000);
    client.views.stopViewWithName('Same');
    expect(ends(client).map((e) => [e.id, e.dur])).toEqual([[first, 2], [second, 3]]);
  });

  it('calls naming a view that does not run are ignored with a warning', async () => {
    const { client, logs } = build();
    await client.ready;
    client.views.stopViewWithName('missing');
    client.views.stopViewWithID('missing-id');
    client.views.pauseViewWithID('missing-id');
    client.views.resumeViewWithID('missing-id');
    client.views.addSegmentationToViewWithName('missing', { a: 1 });
    client.views.addSegmentationToViewWithID('missing-id', { a: 1 });
    expect(logs.filter(([level, msg]) => level === 'warn' && /no running view|not running/.test(msg))).toHaveLength(6);
    expect(viewEvents(client)).toEqual([]);
  });
});

describe('view segmentation (guide § View Tracking, View Structure)', () => {
  it('the SDK\'s own keys cannot be overridden by the app\'s segmentation', async () => {
    const { client, logs } = build({ getViewUrl: () => '/real-path' });
    await client.ready;
    client.views.start('Real', { name: 'Fake', visit: 7, view: '/fake', domain: 'evil.example', start: 1, segment: 'x', bounce: 1, exit: 1, dur: 9, plan: 'pro' });
    const [view] = starts(client);
    expect(view.segmentation).toEqual({ name: 'Real', visit: 1, view: '/real-path', domain: location.hostname, plan: 'pro' });
    expect(warned(logs, /reserved/)).toBe(true);
  });

  it('global view segmentation goes on start and end events; the call\'s own keys win', async () => {
    const { client } = build({ globalViewSegmentation: { app: 'shop', tier: 'free' } });
    await client.ready;
    const id = client.views.start('Cart', { tier: 'pro' });
    client.views.stopViewWithID(id, { step: 2 });
    const [start] = starts(client);
    const [end] = ends(client);
    expect(start.segmentation).toMatchObject({ app: 'shop', tier: 'pro' });
    expect(end.segmentation).toEqual({ name: 'Cart', app: 'shop', tier: 'free', step: 2 });
  });

  it('setGlobalViewSegmentation replaces and updateGlobalViewSegmentation merges', async () => {
    const { client } = build({ globalViewSegmentation: { a: 1 } });
    await client.ready;
    client.views.setGlobalViewSegmentation({ b: 2 });
    client.views.start('One');
    client.views.updateGlobalViewSegmentation({ c: 3 });
    client.views.start('Two');
    const [one, two] = starts(client);
    expect(one.segmentation).toMatchObject({ b: 2 });
    expect(one.segmentation).not.toHaveProperty('a');
    expect(two.segmentation).toMatchObject({ b: 2, c: 3 });
  });

  it('segmentation added to a view by ID or name goes on its end event', async () => {
    const { client } = build();
    await client.ready;
    const id = client.views.start('Form');
    client.views.addSegmentationToViewWithID(id, { a: 1 });
    client.views.addSegmentationToViewWithName('Form', { b: 2 });
    client.views.stopAllViews({ c: 3 });
    expect(ends(client)[0].segmentation).toEqual({ name: 'Form', a: 1, b: 2, c: 3 });
  });
});

describe('pause and resume (guide § View Tracking, pauseViewWithID / resumeViewWithID)', () => {
  it('pausing reports the time so far; resuming counts again without a new start event', async () => {
    const { client, logs } = build();
    await client.ready;
    const id = client.views.start('Video');
    vi.advanceTimersByTime(3000);
    client.views.pauseViewWithID(id);
    client.views.pauseViewWithID(id);
    vi.advanceTimersByTime(5000);
    client.views.resumeViewWithID(id);
    client.views.resumeViewWithID(id);
    vi.advanceTimersByTime(2000);
    client.views.stopViewWithID(id);
    expect(starts(client)).toHaveLength(1);
    expect(ends(client).map((e) => [e.id, e.dur])).toEqual([[id, 3], [id, 2]]);
    expect(logs.filter(([level, msg]) => level === 'warn' && /paused/.test(msg))).toHaveLength(2);
  });

  it('stopping a paused view reports a duration of 0', async () => {
    const { client } = build();
    await client.ready;
    const id = client.views.start('Video');
    vi.advanceTimersByTime(3000);
    client.views.pauseViewWithID(id);
    vi.advanceTimersByTime(3000);
    client.views.stopViewWithID(id);
    expect(ends(client).map((e) => e.dur)).toEqual([3, 0]);
  });
});

describe('auto-stopped and manual views (guide § View Tracking, startAutoStoppedView / startView)', () => {
  it('a manual view does not stop the running auto-stopped view; the next auto-stopped view does', async () => {
    const { client } = build();
    await client.ready;
    const auto = client.views.startAutoStoppedView('Page A');
    client.views.start('Dialog');
    expect(ends(client)).toEqual([]);
    client.views.startAutoStoppedView('Page B');
    expect(ends(client).map((e) => e.id)).toEqual([auto]);
  });
});

describe('the first view flag (guide § View Tracking, First View Flag)', () => {
  it('only the first view of a running session gets start:1, again after the next session begins', async () => {
    const { client } = build({ manualSessionControl: true }, [sessions({ sessionCookie: false })]);
    await client.ready;
    client.views.start('Before session');
    client.sessions.begin();
    client.views.start('First');
    client.views.start('Second');
    client.sessions.end();
    client.sessions.begin();
    client.views.start('Next session');
    expect(starts(client).map((e) => [e.segmentation.name, e.segmentation.start ?? 0])).toEqual([
      ['Before session', 0], ['First', 1], ['Second', 0], ['Next session', 1],
    ]);
  });
});

describe('automatic view tracking (guide § View Tracking, enableAutomaticViewTracking)', () => {
  it('route views are auto-stopped views: each one ends when the next route starts', async () => {
    const win = fakeWindow('/home');
    const { client } = build({}, [spaViews({ target: win, initialView: true })]);
    await client.ready;
    vi.advanceTimersByTime(4000);
    win.location.pathname = '/pricing';
    win.history.pushState({}, '', '/pricing');
    vi.advanceTimersByTime(0);
    expect(starts(client).map((e) => e.segmentation.name)).toEqual(['/home', '/pricing']);
    expect(ends(client).map((e) => [e.segmentation.name, e.dur])).toEqual([['/home', 4]]);
  });

  it('while automatic view tracking is on, manual view calls are ignored with a warning', async () => {
    const { client, logs } = build({}, [spaViews({ target: fakeWindow() })]);
    await client.ready;
    expect(client.views.start('Manual')).toBeUndefined();
    expect(client.views.startAutoStoppedView('Manual')).toBeUndefined();
    expect(starts(client)).toEqual([]);
    expect(warned(logs, /automatic view tracking/)).toBe(true);
  });

  it('the server setting avt off turns automatic view tracking off, so manual calls work', async () => {
    const win = fakeWindow('/home');
    const { client } = build({ behaviorSettings: { c: { avt: false } } }, [spaViews({ target: win, initialView: true })]);
    await client.ready;
    win.location.pathname = '/pricing';
    win.history.pushState({}, '', '/pricing');
    expect(starts(client)).toEqual([]);
    expect(client.views.start('Manual')).toEqual(expect.any(String));
  });

  it('a device ID change without merge stops the running views and starts a view for the current route under the new ID', async () => {
    const win = fakeWindow('/home');
    const { client } = build({}, [spaViews({ target: win, initialView: true })]);
    await client.ready;
    vi.advanceTimersByTime(1000);
    const oldId = client.deviceId;
    client.changeDeviceID('new-user', { merge: false });
    const oldIdViews = client.snapshotQueues().rq
      .filter((r) => r.payload.device_id === oldId)
      .flatMap((r) => r.payload.events || [])
      .filter((e) => e.key === '[CLY]_view');
    expect(oldIdViews.map((e) => [e.segmentation.name, e.dur ?? null])).toEqual([['/home', null], ['/home', 1]]);
    expect(client.snapshotQueues().eq.filter((e) => e.key === '[CLY]_view').map((e) => e.segmentation.name)).toEqual(['/home']);
    expect(client.deviceId).toBe('new-user');
  });
});
