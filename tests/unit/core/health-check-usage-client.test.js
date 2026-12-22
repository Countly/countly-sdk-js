import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { spaViews } from '../../../src/plugins/browser/spa-views/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { location } from '../../../src/plugins/location/index.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const KEY = 'countly:TEST_KEY:healthCheck';
const OK = { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
const transport = () => {
  const sent = [];
  return { sent, async send(req) { sent.push(structuredClone(req)); return OK; }, destroy() {} };
};

const start = async (cfg = {}, ...plugins) => {
  const storage = memoryStorage();
  const client = createTestClient({ storage, transport: transport(), ...cfg });
  for (const plugin of plugins) client.use(plugin);
  await client.ready;
  await vi.advanceTimersByTimeAsync(5);
  return { client, storage };
};
const counted = async ({ client, storage }) => {
  client._persistQueuesNow();
  await vi.advanceTimersByTimeAsync(5);
  const raw = await storage.get(KEY);
  const state = raw ? JSON.parse(raw) : {};
  return { fu: state.MU || {}, lc: state.LC || {} };
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('method usage (guide § Health Checks, method usage)', () => {
  it('manual session calls count begin, update and end, also when they are ignored', async () => {
    const run = await start({}, sessions());
    run.client.sessions.begin();
    run.client.sessions.begin();
    run.client.sessions.update();
    run.client.sessions.end();
    run.client.sessions.end();
    const { fu, lc } = await counted(run);
    expect(fu.sessions).toEqual({ begin: 2, update: 1, end: 2 });
    expect(lc).toMatchObject({ w760: 2 });
  });

  it('automatic sessions count begin:a, update:a and end:a; manual calls meanwhile record w740', async () => {
    const run = await start({ behaviorSettings: { c: { ast: true } } }, sessions());
    await vi.advanceTimersByTimeAsync(61_000);
    run.client.sessions.begin();
    run.client.sessions.update();
    run.client.sessions.end();
    const { fu, lc } = await counted(run);
    expect(fu.sessions).toMatchObject({ 'begin:a': 1, 'update:a': 1, begin: 1, update: 1, end: 1 });
    expect(fu.sessions['end:a']).toBeUndefined();
    expect(lc).toMatchObject({ w740: 3 });
  });

  it('events count record once per app call, start, end and cancel; not the events the SDK records itself', async () => {
    const run = await start({}, events(), content());
    run.client.events.track({ key: 'a' });
    run.client.events.track({ key: 'b' }, { consentFeature: 'events', recordedBySdk: true });
    run.client.events.startEvent('t');
    run.client.events.endEvent({ key: 't' });
    run.client.events.startEvent('u');
    run.client.events.cancelEvent('u');
    const { fu } = await counted(run);
    expect(fu.events).toEqual({ record: 1, start: 2, end: 1, cancel: 1 });
  });

  it('views count start, startAuto, stop, stopAll, pause and resume', async () => {
    const run = await start({}, events(), views());
    const id = run.client.views.start('A');
    run.client.views.track('B');
    run.client.views.pauseViewWithID(id);
    run.client.views.resumeViewWithID(id);
    run.client.views.stopViewWithID(id);
    run.client.views.stop('B');
    run.client.views.stopAllViews();
    const { fu } = await counted(run);
    expect(fu.views).toEqual({ start: 1, startAuto: 1, pause: 1, resume: 1, stop: 2, stopAll: 1 });
  });

  it('a view that automatic view tracking starts counts start:a', async () => {
    const run = await start({ getViewUrl: () => '/home' }, events(), views(), spaViews());
    run.client.views._startAutomatic('/next');
    const { fu } = await counted(run);
    expect(fu.views['start:a']).toBeGreaterThanOrEqual(1);
    expect(fu.views.start).toBeUndefined();
  });

  it('crashes count record, log, clear and record:a', async () => {
    const run = await start({}, crashes());
    run.client.crashes.recordHandledException(new Error('x'));
    run.client.crashes.addBreadcrumb('step');
    run.client.crashes.clearCrashBreadcrumbs();
    run.client.crashes.enableCrashReporting();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('boom'), message: 'boom' }));
    const { fu } = await counted(run);
    expect(fu.crashes).toEqual({ record: 1, log: 1, clear: 1, 'record:a': 1 });
  });

  it('while consent is required, an area without consent is not counted', async () => {
    const run = await start({ requireConsent: true, consent: ['views'] }, events(), views());
    run.client.events.track({ key: 'a' });
    run.client.events.endEvent({ key: 'nope' });
    run.client.views.start('A');
    const { fu, lc } = await counted(run);
    expect(fu.events).toBeUndefined();
    expect(lc.w720).toBeUndefined();
    expect(fu.views).toEqual({ start: 1 });
  });
});

describe('log codes (guide § Health Checks, log codes)', () => {
  it('event conditions record w701, w720, w721, w722 and w750', async () => {
    const run = await start({}, events());
    run.client.events.track({ key: '' });
    run.client.events.endEvent({ key: 'none' });
    run.client.events.cancelEvent('none');
    run.client.events.startEvent('t');
    run.client.events.startEvent('t');
    run.client.events.track({ key: 'a', count: 0, dur: -1, timestamp: -5 });
    const { lc } = await counted(run);
    expect(lc).toMatchObject({ w701: 1, w720: 1, w721: 1, w722: 1, w750: 3 });
  });

  it('limits record w201, w202 and w203; unsupported segmentation values w206', async () => {
    const run = await start({ behaviorSettings: { c: { lkl: 3, lvs: 3, lsv: 1 } } }, events());
    run.client.events.track({ key: 'longkey', segmentation: { a: 'long value', b: 1, c: () => 1 } });
    const { lc } = await counted(run);
    expect(lc).toMatchObject({ w201: 1, w202: 1, w203: 1, w206: 1 });
  });

  it('view conditions record w710, w730, w731 and w740', async () => {
    const run = await start({}, events(), views());
    run.client.views.start('');
    run.client.views.stopViewWithID('missing');
    const id = run.client.views.start('A');
    run.client.views.resumeViewWithID(id);
    run.client.views.pauseViewWithID(id);
    run.client.views.pauseViewWithID(id);
    const { lc } = await counted(run);
    expect(lc).toMatchObject({ w710: 1, w730: 1, w731: 2 });

    const auto = await start({}, events(), views(), spaViews());
    auto.client.views.start('manual');
    expect((await counted(auto)).lc).toMatchObject({ w740: 1 });
  });

  it('a cut stack trace records w205', async () => {
    const run = await start({ behaviorSettings: { c: { lbc: 100, ltl: 2, ltlpt: 5 } } }, crashes());
    run.client.crashes.recordHandledException({ name: 'E', message: 'm', stack: 'a\nb\nc\nd' });
    expect((await counted(run)).lc).toMatchObject({ w205: 1 });
  });

  it('device ID, consent and server URL calls with invalid input record w601, w402 and e102', async () => {
    const run = await start({ requireConsent: true });
    run.client.changeDeviceID('');
    run.client.setID(42);
    run.client.giveConsent('no-such-feature');
    run.client.changeServerUrl('not a url');
    expect((await counted(run)).lc).toMatchObject({ w601: 2, w402: 1, e102: 1 });
  });

  it('the server turning tracking off records w505 for each call it ignores', async () => {
    const run = await start({ behaviorSettings: { c: { tracking: false } } }, events(), views(), crashes());
    run.client.events.track({ key: 'a' });
    run.client.views.start('A');
    run.client.crashes.recordHandledException(new Error('x'));
    expect((await counted(run)).lc).toMatchObject({ w505: 3 });
  });

  it('a full event queue moves its events into a request and records no code', async () => {
    const run = await start({ testMode: true, testModeEq: true, maxEventBatchSize: 5000 }, events());
    for (let i = 0; i < 1002; i++) run.client.events.track({ key: 'e' + i });
    expect(run.client.snapshotQueues().rq).toHaveLength(1);
    expect((await counted(run)).lc.w311).toBeUndefined();
  });

  it('a full request queue records w310 for each dropped request', async () => {
    const run = await start({ testMode: true, behaviorSettings: { c: { rqs: 2 } } }, events());
    for (let i = 0; i < 5; i++) run.client.addDirectRequest({ custom_key: String(i) });
    await vi.advanceTimersByTimeAsync(5);
    expect((await counted(run)).lc).toMatchObject({ w310: 3 });
  });

  it('an invalid config value records w121', async () => {
    const run = await start({ failTimeoutMs: 5, requestTimeoutMs: 'x' });
    expect((await counted(run)).lc).toMatchObject({ w121: 2 });
  });
});

describe('log codes of other features (guide § Health Checks, log codes)', () => {
  it('invalid user properties and location values record w700; invalid session minutes w121', async () => {
    const run = await start({}, users(), location(), sessions({ inactivityMin: -1 }));
    run.client.users.setProperty('plan', undefined);
    run.client.users.set({ byear: 'soon' });
    run.client.location.setLocation({ countryCode: 'tr' });
    expect((await counted(run)).lc).toMatchObject({ w700: 3, w121: 1 });
  });

  it('a city without its country, or the other way round, records w770', async () => {
    const run = await start({ location: { city: 'Berlin' } }, location());
    run.client.location.setLocation('DE', undefined);
    run.client.location.setLocation('DE', 'Berlin');
    expect((await counted(run)).lc).toEqual({ w770: 2 });
  });

  it('a storage fallback records w502', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      const client = createBrowserClient({ appKey: 'K', url: 'https://t.example', disableSBSUpdates: true, disableHealthCheck: true, disableHeartbeat: true });
      await client.ready;
      client._persistQueuesNow();
      await vi.advanceTimersByTimeAsync(5);
      const stored = JSON.parse(await client.config.storage.get('countly:K:healthCheck'));
      expect(stored.LC).toMatchObject({ w502: 1 });
      await client.destroy();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('a second legacy init records w110; a deprecated legacy call w120', async () => {
    const run = await start();
    const Countly = wireLegacyShim({ buildClient: () => run.client });
    Countly.noHeartBeat = true;
    const instance = Countly.init({ app_key: 'TEST_KEY', url: 'https://test.count.ly' });
    Countly.init({ app_key: 'TEST_KEY', url: 'https://test.count.ly' });
    instance.report_conversion('campaign');
    instance.report_feedback({ widget_id: 'w', rating: 1 });
    instance.show_feedback_popup('w');
    instance.initialize_feedback_popups(['w']);
    instance.enable_feedback({ widgets: ['w'] });
    instance.opt_out();
    instance.opt_in();
    const { lc } = await counted(run);
    expect(lc).toMatchObject({ w110: 1, w120: 7 });
  });
});

describe('the health check request (guide § Health Checks, Networking and Params)', () => {
  it('carries fu and lc, as {} when nothing was counted', async () => {
    const t = transport();
    const client = createTestClient({ transport: t, disableHealthCheck: false });
    await client.ready;
    await vi.advanceTimersByTimeAsync(20);
    const hc = JSON.parse(t.sent.find((r) => r.payload.hc !== undefined).payload.hc);
    expect(hc.fu).toEqual({});
    expect(hc.lc).toEqual({});
  });
});
