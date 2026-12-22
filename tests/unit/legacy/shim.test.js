import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { isResponseValidStrict, isResponseValidBroad } from '../../../src/core/request-builder.js';
import { events } from '../../../src/plugins/events/index.js';
import { users }  from '../../../src/plugins/users/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { attribution } from '../../../src/plugins/attribution/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { clicks } from '../../../src/plugins/browser/clicks/index.js';
import { scrolls } from '../../../src/plugins/browser/scrolls/index.js';
import { testUtils } from '../../../src/plugins/test-utils/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { starRating } from '../../../src/plugins/star-rating/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(events());
const buildFullClient = (init) => createTestClient(init).use(events()).use(users());
const buildFullClientWithSessions = (init) => createTestClient(init).use(events()).use(users()).use(sessions());
// Manual widget reporting delegates to the feedback/star-rating plugins (as the
// real legacy build composes them, src/legacy/index.js), so the test client must too.
const buildFeedbackClient = (init) => createTestClient(init).use(events()).use(feedback()).use(starRating());

describe('legacy shim', () => {
  it('Countly.q is drained on init in order', () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.q.push(['add_event', { key: 'a' }]);
    Countly.q.push(['add_event', { key: 'b' }]);
    Countly.init({ app_key: 'K', url: 'https://t' });
    expect(Countly.i.K).toBeDefined();
  });

  it('translates snake_case config to camelCase', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', max_events: 7, require_consent: true });
    expect(client.config.maxEventBatchSize).toBe(7);
    expect(client.config.requireConsent).toBe(true);
  });

  // The canonical async snippet pre-creates
  // window.Countly = { q:[...], app_key, url } before the bundle loads, then
  // calls init() with no args. The shim must ADOPT that pre-existing global
  // (queue + direct setters) instead of overwriting it with a fresh {q:[]}.
  it('adopts a pre-existing globalThis.Countly async-snippet (queue + app_key/url)', () => {
    globalThis.Countly = { q: [['add_event', { key: 'pre-load' }]], app_key: 'SNIPPET_KEY', url: 'https://snippet.server' };
    try {
      const Countly = wireLegacyShim({ buildClient });
      expect(Countly.q).toContainEqual(['add_event', { key: 'pre-load' }]);
      expect(Countly.app_key).toBe('SNIPPET_KEY');
      expect(Countly.url).toBe('https://snippet.server');
      const client = Countly.init();                 // no args → reads adopted app_key/url
      expect(client.config.appKey).toBe('SNIPPET_KEY');
      expect(client.config.url).toBe('https://snippet.server');
    } finally {
      delete globalThis.Countly;
    }
  });

  it('maps legacy metrics override config → cfg.metricOverride', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', metrics: { _os: 'X', _foo: 'bar' } });
    expect(client.config.metricOverride).toEqual({ _os: 'X', _foo: 'bar' });
  });

  it('inverts legacy enable_orientation_tracking:false → disableOrientationTracking:true', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', enable_orientation_tracking: false });
    expect(client.config.disableOrientationTracking).toBe(true);
  });

  it('enable_orientation_tracking:true → disableOrientationTracking:false', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K2', url: 'https://t', enable_orientation_tracking: true });
    expect(client.config.disableOrientationTracking).toBe(false);
  });

  it('no enable_orientation_tracking → disableOrientationTracking stays default false', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K3', url: 'https://t' });
    expect(client.config.disableOrientationTracking).toBe(false);
  });

  it('maps legacy heatmap_whitelist → cfg.heatmapWhitelist', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', heatmap_whitelist: ['https://dash.count.ly'] });
    expect(client.config.heatmapWhitelist).toEqual(['https://dash.count.ly']);
  });

  it('_internals.setToken/getToken roundtrip (heatmap recorder auth; getToken consumes)', () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.init({ app_key: 'K', url: 'https://t' });
    Countly._internals.setToken('tok-1');
    expect(Countly._internals.getToken()).toBe('tok-1');
    expect(Countly._internals.getToken()).toBeFalsy();   // consumed on read
  });

  it('bridges init({onload}) callbacks to client.ready (fired once, with the instance)', async () => {
    vi.useRealTimers();
    const Countly = wireLegacyShim({ buildClient });
    const calls = [];
    const client = Countly.init({ app_key: 'K', url: 'https://t', onload: [(c) => calls.push(c)] });
    await client.ready;
    expect(calls).toEqual([client]);
  });

  it('bridges the global Countly.onload array when no init onload is given', async () => {
    vi.useRealTimers();
    const Countly = wireLegacyShim({ buildClient });
    const calls = [];
    Countly.onload = [() => calls.push('global')];
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    expect(calls).toEqual(['global']);
  });

  it('a throwing onload callback does not break the others or the SDK', async () => {
    vi.useRealTimers();
    const Countly = wireLegacyShim({ buildClient });
    const calls = [];
    const client = Countly.init({ app_key: 'K', url: 'https://t', onload: [() => { throw new Error('boom'); }, () => calls.push('ok')] });
    await client.ready;
    expect(calls).toEqual(['ok']);
  });

  it('does not leak the onload array into core config', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', onload: [() => {}] });
    expect(client.config.onload).toBeUndefined();
  });

  it('maps legacy crash_filter_callback → cfg.legacyCrashFilter', () => {
    const Countly = wireLegacyShim({ buildClient });
    const fn = () => {};
    const client = Countly.init({ app_key: 'K', url: 'https://t', crash_filter_callback: fn });
    expect(client.config.legacyCrashFilter).toBe(fn);
    expect(client.config.crashFilter).toBeUndefined();
  });

  it('folds legacy country_code/city/ip_address into cfg.location', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', country_code: 'DE', city: 'Berlin', ip_address: '1.2.3.4' });
    expect(client.config.location).toEqual({ country: 'DE', city: 'Berlin', ip: '1.2.3.4' });
  });

  it('folds a partial legacy location (country_code only) into cfg.location', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', country_code: 'DE' });
    expect(client.config.location).toEqual({ country: 'DE' });
  });

  it('does not leak raw legacy location keys into core config', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', country_code: 'DE', city: 'Berlin', ip_address: '1.2.3.4' });
    expect(client.config.country_code).toBeUndefined();
    expect(client.config.city).toBeUndefined();
    expect(client.config.ip_address).toBeUndefined();
  });

  it('Countly.app_key + .url copied into init', () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.app_key = 'KEY';
    Countly.url = 'https://t';
    const client = Countly.init({});
    expect(client.appKey).toBe('KEY');
  });

  // Component 3: the 6 legacy init limit keys map into the behaviorSettings
  // bootstrap channel so the SBS-driven limits honor them with
  // zero core changes. The bootstrap is `cfg.behaviorSettings = { c: {...} }`
  // (behavior-settings.js applyToEffective reads `.c`). We assert both the
  // translated config shape and the observable truncation it produces.
  it('maps the 6 legacy limit init keys to the developer limit options', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const client = Countly.init({
      app_key: 'K', url: 'https://t',
      max_key_length: 8,
      max_value_size: 9,
      max_segmentation_values: 3,
      max_breadcrumb_count: 2,
      max_stack_trace_lines_per_thread: 4,
      max_stack_trace_line_length: 10,
    });
    expect(client.config.max_key_length).toBeUndefined();
    expect(client.config.max_value_size).toBeUndefined();
    expect(client.config).toMatchObject({
      maxKeyLength: 8, maxValueSize: 9, maxSegmentationValues: 3, maxBreadcrumbCount: 2,
      maxStackTraceLinesPerThread: 4, maxStackTraceLineLength: 10,
    });
    expect(client.config.behaviorSettings).toBeUndefined();
    // Observable: user_details string fields truncate to lvs(9); custom-key
    // count caps at lsv(3); custom keys truncate to lkl(8).
    await client.flush();
    client.users.set({
      name: 'A very long name beyond nine',
      custom: { keykeykeykey: 'v', b: 1, c: 2, d: 3, e: 4 },
    });
    await client.flush();
    const ud = inspectRequests(client.config.transport).sent[0].payload.user_details;
    expect(ud.name).toHaveLength(9);
    expect(Object.keys(ud.custom)).toHaveLength(3);          // lsv cap
    expect(Object.keys(ud.custom)[0]).toBe('keykeyke');       // lkl(8) key trunc
  });


  it('provided behavior_settings win over the limit init keys for the keys they contain', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const client = Countly.init({
      app_key: 'K', url: 'https://t',
      max_key_length: 8,
      max_value_size: 9,
      behavior_settings: { c: { lvs: 4, eqs: 5 } },
    });
    expect(client.config.behaviorSettings).toEqual({ c: { lvs: 4, eqs: 5 } });
    expect(client.config.maxKeyLength).toBe(8);
    await client.flush();
    client.users.set({ name: 'longname' });
    await client.flush();
    const ud = inspectRequests(client.config.transport).sent[0].payload.user_details;
    expect(ud.name).toHaveLength(4); // lvs from behavior_settings, not the key
  });


  // M15: A queued ['init', ...] item from Countly.q must not cause infinite
  // re-replay. The outer init() owns the queue drain; a nested init() during
  // replay returns its client without re-replaying.
  it('Countly.q with a queued init does not recurse (M15)', () => {
    const Countly = wireLegacyShim({ buildClient });
    // Pre-queue a nested init that would otherwise re-drain the (now empty)
    // queue and rebuild an unnecessary second client.
    Countly.q.push(['init', { app_key: 'K2', url: 'https://t2' }]);
    Countly.q.push(['add_event', { key: 'after-init' }]);
    // Outer init completes without throwing or hanging.
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t1' });
    expect(c1.appKey).toBe('K1');
    // Both instances were registered.
    expect(Countly.i.K1).toBeDefined();
    expect(Countly.i.K2).toBeDefined();
  });

  // === _internals namespace ===
  describe('_internals', () => {
    it('processAsyncQueue() drains Countly.q in order and skips unknown methods', () => {
      const Countly = wireLegacyShim({ buildClient });
      Countly.noHeartBeat = true;
      Countly.init({ app_key: 'K', url: 'https://t' });
      Countly.q.push(['track_errors']);                 // unknown — skipped silently
      Countly.q.push(['add_event', { key: 'e1' }]);
      Countly.q.push(['add_event', { key: 'e2' }]);
      expect(Countly.q.length).toBe(3);
      Countly._internals.processAsyncQueue();
      expect(Countly.q.length).toBe(0);
    });

    it('processAsyncQueue() does not recurse via hook-wrapped replayed methods', () => {
      const Countly = wireLegacyShim({ buildClient });
      Countly.noHeartBeat = true;
      Countly.init({ app_key: 'K', url: 'https://t' });
      Countly.q.push(['add_event', { key: 'e1' }]);     // add_event re-calls processAsyncQueue
      expect(() => Countly._internals.processAsyncQueue()).not.toThrow();
      expect(Countly.q.length).toBe(0);
    });

    it('sendEventsForced() drains .q then flushes events into the request queue', async () => {
      const Countly = wireLegacyShim({ buildClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.q.push(['add_event', { key: 'e1' }]);
      Countly.q.push(['add_event', { key: 'e2' }]);
      await Countly._internals.sendEventsForced();
      expect(Countly.q.length).toBe(0);
      const sent = inspectRequests(client.config.transport).sentExcludingConsent();
      const eventKeys = sent.flatMap(r => (r.payload.events ?? []).map(e => e.key));
      expect(eventKeys).toEqual(expect.arrayContaining(['e1', 'e2']));
    });

    it('re-exports the response validators', () => {
      const Countly = wireLegacyShim({ buildClient });
      expect(Countly._internals.isResponseValid).toBe(isResponseValidStrict);
      expect(Countly._internals.isResponseValidBroad).toBe(isResponseValidBroad);
    });

    it('closeContent() is a safe no-op', () => {
      const Countly = wireLegacyShim({ buildClient });
      expect(() => Countly._internals.closeContent()).not.toThrow();
    });
  });

  // === noHeartBeat gating ===
  describe('noHeartBeat', () => {
    // These two exercise the shim's noHeartBeat→disableHeartbeat translation, so
    // they need a PRODUCTION-default builder (heartbeat enabled). The file-level
    // createTestClient default now forces disableHeartbeat:true (manual control),
    // which would both fail the "false by default" case AND make the "forwards
    // true" case pass trivially. Reset the override so the shim is what's tested.
    const buildClientHB = (init) => createTestClient({ disableHeartbeat: false, ...init }).use(events());

    it('forwards disableHeartbeat:true to the client when noHeartBeat is set', () => {
      const Countly = wireLegacyShim({ buildClient: buildClientHB });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      expect(client.config.disableHeartbeat).toBe(true);
    });

    it('leaves disableHeartbeat false by default', () => {
      const Countly = wireLegacyShim({ buildClient: buildClientHB });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      expect(client.config.disableHeartbeat).toBe(false);
    });

    it('starts a shim-level interval that drains .q when heartbeat is enabled', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.q.push(['add_event', { key: 'hb' }]);
      // Advance past one shim tick (500 ms) so the interval drains .q.
      await vi.advanceTimersByTimeAsync(600);
      expect(Countly.q.length).toBe(0);
      Countly.halt();
    });

    it('does not start the shim interval when noHeartBeat is set', async () => {
      const Countly = wireLegacyShim({ buildClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.q.push(['add_event', { key: 'hb' }]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(Countly.q.length).toBe(1);                 // never auto-drained
    });

    it('halt() clears the shim interval so .q is no longer drained', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.halt();
      Countly.q.push(['add_event', { key: 'hb' }]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(Countly.q.length).toBe(1);                 // interval gone after halt
    });

    it('destroying the default client clears the shim interval (no leak)', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      await client.destroy();                            // DESTROY bus event → stopShimHeartbeat
      Countly.q.push(['add_event', { key: 'hb' }]);
      await vi.advanceTimersByTimeAsync(2000);
      expect(Countly.q.length).toBe(1);                 // interval torn down with the client
    });
  });

  // === test_mode_eq / clear_stored_id config mapping ===
  describe('legacy config translation — test/device-id flags', () => {
    it('maps test_mode_eq → testModeEq and clear_stored_id → clearStoredID', () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({
        app_key: 'K', url: 'https://t', test_mode_eq: true, clear_stored_id: true,
      });
      expect(client.config.testModeEq).toBe(true);
      expect(client.config.clearStoredID).toBe(true);
    });

    it('shim tick drains .q but does NOT fold events when test_mode_eq is set', async () => {
      const buildWithTestUtils = (init) => createTestClient(init).use(events()).use(testUtils());
      const Countly = wireLegacyShim({ buildClient: buildWithTestUtils });
      const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode_eq: true });
      await client.ready;
      Countly.q.push(['add_event', { key: 'held' }]);
      // Past the 1 ms kickoff tick and one 500 ms interval tick.
      await vi.advanceTimersByTimeAsync(600);
      expect(Countly.q.length).toBe(0);                  // .q was drained by the tick
      expect(client.snapshotQueues().eq.length).toBe(1); // …but the event was NOT folded
      Countly.halt();
    });
  });

  // === userData accumulating builder ===
  describe('userData', () => {
    it('accumulates set() into custom and emits one user_details on save()', async () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent('users');
      Countly.userData.set('name', 'test_user');
      Countly.userData.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sentExcludingConsent();
      const ud = sent.map(r => r.payload.user_details).find(Boolean);
      expect(ud.custom.name).toBe('test_user');
    });

    it('a second operator on the same key saves the first one in its own request', async () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent('users');
      Countly.userData.push('array-property', 'new-value');
      Countly.userData.pull('array-property', 'value-to-remove');
      Countly.userData.set_once('unique-property', 'unique-value');
      Countly.userData.increment_by('counter', 5);
      Countly.userData.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sentExcludingConsent();
      const details = sent.map(r => r.payload.user_details).filter(Boolean);
      expect(details).toEqual([
        { custom: { 'array-property': { $push: ['new-value'] } } },
        { custom: {
          'array-property': { $pull: ['value-to-remove'] },
          'unique-property': { $setOnce: 'unique-value' },
          counter: { $inc: 5 },
        } },
      ]);
    });

    it('resets the accumulator after save()', async () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent('users');
      Countly.userData.set('a', '1');
      Countly.userData.save();
      Countly.userData.set('b', '2');
      Countly.userData.save();
      await client.flush();
      const sent = inspectRequests(client.config.transport).sentExcludingConsent();
      const details = sent.map(r => r.payload.user_details).filter(Boolean);
      const last = details[details.length - 1];
      // Second save must NOT carry the first save's `a` key.
      expect(last.custom.a).toBeUndefined();
      expect(last.custom.b).toBe('2');
    });

    // === Component 1: flushPendingUserData() — interleaved set + tracked op ===
    // TDD: FAIL first, then implement flushPendingUserData() in shim.js.

    it('interleaved set() + begin_session: custom-only UP emitted BEFORE session', async () => {
      // Legacy begin_session calls userData.save(true) which flushes
      // pendingCustom as a standalone user_details{custom} request BEFORE the
      // begin-session request lands in rq.
      const Countly = wireLegacyShim({ buildClient: buildFullClientWithSessions });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent(['users', 'sessions']);

      Countly.userData.set('name', 'John');
      Countly.begin_session();

      // First rq entry must be user_details{custom:{name:'John'}}
      const snap1 = client.snapshotQueues();
      expect(snap1.rq.length).toBeGreaterThanOrEqual(2);
      const udEnv = snap1.rq[0];
      const sessEnv = snap1.rq[1];
      expect(udEnv.payload.user_details).toBeDefined();
      expect(udEnv.payload.user_details.custom.name).toBe('John');
      expect(sessEnv.payload.begin_session).toBe(1);

      // Accumulator must have been reset — a second begin_session must NOT
      // re-emit the same custom block.
      Countly.begin_session();
      const snap2 = client.snapshotQueues();
      // Only one new begin_session added, no extra user_details.
      const udEnvs = snap2.rq.filter(e => e.payload.user_details !== undefined);
      expect(udEnvs.length).toBe(1);
    });

    it('user_details(full) after a pending set: one user_details request with both (guide § User Profiles, Combining Changes)', async () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent(['users', 'events']);

      Countly.userData.set('age', 30);
      Countly.user_details({ name: 'Alice', custom: { role: 'admin' } });
      Countly.userData.save();

      const snap = client.snapshotQueues();
      const udEnvs = snap.rq.filter(e => e.payload.user_details !== undefined);
      expect(udEnvs.length).toBe(1);
      expect(udEnvs[0].payload.user_details.name).toBe('Alice');
      expect(udEnvs[0].payload.user_details.custom).toEqual({ age: 30, role: 'admin' });
    });

    it('pre-init set() survives an interleaved pre-init begin_session/add_event and is adopted by init()', async () => {
      // Regression: the global begin_session/add_event
      // now delegate to the facade, which no-ops while defaultInstance is null.
      // So userData buffered BEFORE init survives a pre-init tracked call and is
      // adopted by init(). (The former inline bodies flushed against the null
      // default instance, which reset preInitState.pendingCustom and dropped it.)
      const Countly = wireLegacyShim({ buildClient: buildFullClientWithSessions });
      Countly.noHeartBeat = true;

      // Pre-init: buffer custom userData, then call tracked globals before init().
      Countly.userData.set('name', 'Pre');
      Countly.begin_session();            // pre-init: must not drop the buffered 'name'
      Countly.add_event({ key: 'pre' });  // same contract for add_event

      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent(['users', 'sessions']);

      // The adopted custom block must still ship; a profile update is sent right away, as in countly-sdk-js.
      Countly.userData.save();
      await vi.advanceTimersByTimeAsync(0);
      const sent = client.config.transport.sent.map((r) => r.payload);
      const queued = client.snapshotQueues().rq.map((e) => e.payload);
      const ud = [...sent, ...queued].find((p) => p && p.user_details !== undefined);
      expect(ud).toBeDefined();
      const details = typeof ud.user_details === 'string' ? JSON.parse(ud.user_details) : ud.user_details;
      expect(details.custom.name).toBe('Pre');
    });
  });

  // === Component 2: dotted .q replay — userData. prefix dispatch ===
  // TDD: FAIL first, then implement dispatchQueueItem() in shim.js.
  describe('dotted .q replay', () => {
    it('userData.set via Countly.q is applied and flushed on next tracked op', async () => {
      // ['userData.set', 'name', 'John'] in q must call Countly.userData.set
      // so that a subsequent begin_session flushes it as a custom UP.
      const Countly = wireLegacyShim({ buildClient: buildFullClientWithSessions });
      Countly.noHeartBeat = true;
      Countly.q.push(['userData.set', 'name', 'John']);
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent(['users', 'sessions']);

      // The init() replay should have called userData.set('name', 'John').
      // Now a begin_session should flush it.
      Countly.begin_session();
      const snap = client.snapshotQueues();
      const udEnvs = snap.rq.filter(e => e.payload.user_details !== undefined);
      expect(udEnvs.length).toBeGreaterThanOrEqual(1);
      expect(udEnvs[0].payload.user_details.custom.name).toBe('John');
    });

    it('unknown dotted name (e.g. foo.bar) does not throw', () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.q.push(['foo.bar', 'arg1']);
      expect(() => Countly.init({ app_key: 'K', url: 'https://t' })).not.toThrow();
    });

    it('content. prefix is skipped without throwing (no namespace yet)', () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.q.push(['content.getSomeContent', 'arg1']);
      expect(() => Countly.init({ app_key: 'K', url: 'https://t' })).not.toThrow();
    });

    it('feedback. prefix is skipped without throwing (no namespace yet)', () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClient });
      Countly.q.push(['feedback.showFirstWidget', 'arg1']);
      expect(() => Countly.init({ app_key: 'K', url: 'https://t' })).not.toThrow();
    });

    it('processAsyncQueue also dispatches dotted userData. items', async () => {
      const Countly = wireLegacyShim({ buildClient: buildFullClientWithSessions });
      Countly.noHeartBeat = true;
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      client.giveConsent(['users', 'sessions']);

      // Push after init — processAsyncQueue should handle the dotted form.
      Countly.q.push(['userData.set', 'city', 'NYC']);
      Countly._internals.processAsyncQueue();

      // Now flush via begin_session to emit the pending custom UP.
      Countly.begin_session();
      const snap = client.snapshotQueues();
      const udEnvs = snap.rq.filter(e => e.payload.user_details !== undefined);
      expect(udEnvs.length).toBeGreaterThanOrEqual(1);
      expect(udEnvs[0].payload.user_details.custom.city).toBe('NYC');
    });
  });
});

  // === change_id merge-branch parity (final-review pin) ===
  // Legacy: the async-queue drain + event-buffer
  // fold happen ONLY in the NON-merge branch; a merge change swaps the id,
  // enqueues old_device_id, and leaves the buffer and Countly.q untouched.
  describe('change_id merge-branch parity', () => {
    it('non-merge change_id drains .q and folds the event buffer into rq', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
      await client.ready;
      Countly.add_event({ key: 'pre-change' });          // buffered
      Countly.q.push(['add_event', { key: 'queued' }]);  // pre-drain command
      Countly.change_id('new-id');                       // non-merge
      expect(Countly.q.length).toBe(0);                  // .q drained
      const snap = client.snapshotQueues();
      expect(snap.eq).toHaveLength(0);                   // buffer folded…
      const eventsEnv = snap.rq.find(env => env.payload && env.payload.events);
      expect(eventsEnv).toBeTruthy();                    // …into the request queue
    });

    it('merge change_id sends the buffered events under the old id before old_device_id, leaving .q untouched', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
      await client.ready;
      const oldId = client.deviceId;
      Countly.add_event({ key: 'kept' });
      Countly.q.push(['add_event', { key: 'still-queued' }]);
      Countly.change_id('merged-id', true);              // merge
      expect(Countly.q.length).toBe(1);                  // .q NOT drained
      const snap = client.snapshotQueues();
      expect(snap.eq).toEqual([]);
      const eventsIdx = snap.rq.findIndex(env => env.payload.events && env.payload.events.some(e => e.key === 'kept'));
      const mergeIdx = snap.rq.findIndex(env => env.payload && env.payload.old_device_id === oldId);
      expect(snap.rq[eventsIdx].payload.device_id).toBe(oldId);
      expect(eventsIdx).toBeGreaterThanOrEqual(0);
      expect(mergeIdx).toBeGreaterThan(eventsIdx);
    });
  });

  // === type exposure ===
  describe('type exposure', () => {
    it('Countly.DeviceIdType is the public NUMERIC enum, URL_PROVIDED included', () => {
      const Countly = wireLegacyShim({ buildClient });
      expect(Countly.DeviceIdType).toEqual({
        DEVELOPER_SUPPLIED: 0,
        SDK_GENERATED:      1,
        TEMPORARY_ID:       2,
        URL_PROVIDED:       3,
      });
    });

    it('get_device_id_type is NUMERIC, undefined with no instance', async () => {
      // legacy public enum is numeric; the spec
      // cross-compares it against wire t.
      const Countly = wireLegacyShim({ buildClient });
      // Before any init: no defaultInstance → undefined
      expect(Countly.get_device_id_type()).toBeUndefined();

      // After init with a developer id → DEVELOPER_SUPPLIED → numeric 0
      const client = Countly.init({ app_key: 'K', url: 'https://t', device_id: 'my-dev-id', test_mode: true });
      await client.ready;
      expect(Countly.get_device_id_type()).toBe(0);
      expect(Countly.get_device_id_type()).toBe(Countly.DeviceIdType.DEVELOPER_SUPPLIED);

      Countly.halt();
    });

    it('_internals.getInternalDeviceIdType returns the numeric internal value', async () => {
      const Countly = wireLegacyShim({ buildClient });

      // Before any init: -1
      expect(Countly._internals.getInternalDeviceIdType()).toBe(-1);

      // Developer-supplied → numeric 0
      const client = Countly.init({ app_key: 'K', url: 'https://t', device_id: 'dev-id', test_mode: true });
      await client.ready;
      expect(Countly._internals.getInternalDeviceIdType()).toBe(0);

      // Enter temp mode → numeric 2
      Countly.enable_offline_mode();
      expect(Countly._internals.getInternalDeviceIdType()).toBe(2);

      // Exit temp mode with a new id → developer-supplied → numeric 0
      Countly.disable_offline_mode('real-id');
      expect(Countly._internals.getInternalDeviceIdType()).toBe(0);

      Countly.halt();
    });

    it('halt() does not clobber Countly.DeviceIdType (static enum survives reset)', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const enumBefore = Countly.DeviceIdType;
      Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
      Countly.halt();
      // After halt the enum must still be the same frozen object
      expect(Countly.DeviceIdType).toBe(enumBefore);
      // legacy public enum is numeric; the spec
      // cross-compares it against wire t.
      expect(Countly.DeviceIdType.DEVELOPER_SUPPLIED).toBe(0);
    });
  });

  // === legacy offline trio + RC wiring ===
  // The mock buildClient here goes through the REAL createClient (via
  // createTestClient), so the offline trio (enableOfflineMode /
  // disableOfflineMode), the temp short-circuit inside changeDeviceID, and the
  // shim's remote_config seeding are all exercisable WITHOUT the real legacy
  // entry. The init offline_mode→temp MAPPING and the RC autoFetchGate /
  // download-callback BRIDGE live in src/legacy/index.js, so those behaviors
  // are covered in the real-entry suites (offline-init-mapping.test.js,
  // rc-sequencing.test.js) instead.
  describe('legacy offline trio + RC wiring', () => {
    it('enable_offline_mode/disable_offline_mode delegate to the client', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.enable_offline_mode();
      expect(Countly.get_device_id()).toBe('[CLY]_temp_id');
      Countly.disable_offline_mode('after');
      expect(Countly.get_device_id()).toBe('after');
      Countly.halt();
    });

    it('change_id during temp mode skips the shim non-merge pre-fold (legacy short-circuit BEFORE the fold, :1570 vs :1585)', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t' });
      await client.ready;
      Countly.enable_offline_mode();
      Countly.add_event({ key: 'buffered-in-temp' });
      Countly.change_id('exit-id', false);
      // The pre-fold must NOT have run (we're in temp mode), so the buffered
      // event is STILL in the event buffer (not folded to rq).
      const { eventQ } = Countly._internals.getLocalQueues();
      expect(eventQ.length).toBeGreaterThan(0);
      expect(Countly.get_device_id()).toBe('exit-id');
      Countly.halt();
    });

    it('seeds client.remote_config from legacy config (default false) and keeps it writable', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const inst = Countly.init({ app_key: 'K2', url: 'https://x.invalid', test_mode: true });
      await inst.ready;
      expect(inst.remote_config).toBe(false);
      inst.remote_config = function cb() {};
      expect(typeof inst.remote_config).toBe('function');
      Countly.halt();
    });

    it('seeds client.remote_config from a supplied legacy remote_config callback', async () => {
      const Countly = wireLegacyShim({ buildClient });
      const cb = function rc() {};
      const inst = Countly.init({ app_key: 'K3', url: 'https://x.invalid', remote_config: cb, test_mode: true });
      await inst.ready;
      expect(inst.remote_config).toBe(cb);
      // `remote_config` must NOT have ridden into the core config.
      expect('remote_config' in inst.config).toBe(false);
      Countly.halt();
    });
  });

describe('test_mode_rq', () => {
  it('toggles the request-queue hold at runtime (legacy test_mode_rq sets this.test_mode, CountlyClass.js#test_mode_rq)', () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    expect(client.config.testMode).toBe(true);
    Countly.test_mode_rq(false);                 // release the hold
    expect(client.config.testMode).toBe(false);
    Countly.test_mode_rq(true);                  // re-arm it
    expect(client.config.testMode).toBe(true);
  });
});

// === Legacy consent aliases ===
describe('legacy consent aliases', () => {
  it('add_consent/remove_consent/check_consent/check_any_consent roundtrip', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', require_consent: true });
    await client.ready;

    // Initially no consents
    expect(Countly.check_any_consent()).toBe(false);
    expect(Countly.check_consent('events')).toBe(false);

    // Give consent for multiple features
    Countly.add_consent(['events', 'views']);
    expect(Countly.check_consent('events')).toBe(true);
    expect(Countly.check_consent('views')).toBe(true);
    expect(Countly.check_any_consent()).toBe(true);

    // Remove consent for all
    Countly.remove_consent(['events', 'views']);
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_consent('views')).toBe(false);
    expect(Countly.check_any_consent()).toBe(false);

    Countly.halt();
  });

  it('add_consent with a single string (non-array)', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', require_consent: true });
    await client.ready;
    Countly.add_consent('events');
    expect(Countly.check_consent('events')).toBe(true);
    expect(Countly.check_any_consent()).toBe(true);
    Countly.halt();
  });

  it('remove_consent with a single string', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', require_consent: true });
    await client.ready;
    Countly.add_consent('events');
    Countly.remove_consent('events');
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_any_consent()).toBe(false);
    Countly.halt();
  });

  it('check_consent returns false when no instance', () => {
    const Countly = wireLegacyShim({ buildClient });
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_any_consent()).toBe(false);
  });
});

describe('userData.save() re-entrancy guard (legacy #isProcessingAsyncFromUserDataSave)', () => {
  it('save() with queued add_events in .q ships [events, user_details] — the replayed add_events must NOT flush the pending custom mid-drain', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.q.push(['add_event', { key: 'e1' }]);
    Countly.q.push(['add_event', { key: 'e2' }]);
    Countly.userData.set('name', 'test_user');
    Countly.userData.save();
    const rq = client.snapshotQueues().rq;
    expect(rq.length).toBe(2);
    expect(rq[0].payload.events?.map(e => e.key)).toEqual(['e1', 'e2']);   // events FIRST (async_queue contract)
    expect(JSON.stringify(rq[1].payload.user_details)).toContain('test_user'); // custom UP second
  });
});

// Bucket C: the manual
// feedback-reporting pair — events with
// type-specific validation and rating clamps.
describe('manual widget reporting (manual_widget_reporting spec)', () => {
  const eq = (Countly) => {
    const { eventQ, requestQ } = Countly._internals.getLocalQueues();
    return [...requestQ.flatMap((r) => (r.events ? JSON.parse(r.events) : [])), ...eventQ];
  };

  it('recordRatingWidgetWithID: valid emits [CLY]_star_rating; drops without id/rating and ratings outside 1 to 5', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFeedbackClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.recordRatingWidgetWithID({ rating: 1 });                  // no id → drop
    Countly.recordRatingWidgetWithID({ widget_id: '123' });           // no rating → drop
    Countly.recordRatingWidgetWithID({ widget_id: '123', rating: 11, comment: 'c' }); // out of range → drop, never clamped
    expect(eq(Countly).length).toBe(0);
    Countly.recordRatingWidgetWithID({ widget_id: '123', rating: 4, comment: 'c' });
    const events = eq(Countly);
    expect(events.length).toBe(1);
    expect(events[0].key).toBe('[CLY]_star_rating');
    expect(events[0].segmentation).toMatchObject({ widget_id: '123', rating: 4, comment: 'c' });
    expect(events[0].segmentation.app_version).toBeDefined();         // default
    Countly.halt();
  });

  it('reportFeedbackWidgetManually: out-of-range ratings rejected; survey spreads answers; null result → closed:1; no _id drops', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFeedbackClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.reportFeedbackWidgetManually({ type: 'nps' }, { d: 1 }, { rating: 2 });          // no _id
    Countly.reportFeedbackWidgetManually({ _id: '1', type: 'nps' }, { d: 1 }, { rating: 11 }); // out of range
    Countly.reportFeedbackWidgetManually({ _id: '4', type: 'rating' }, { d: 1 }, { rating: 6 }); // out of range
    expect(eq(Countly).length).toBe(0);
    Countly.reportFeedbackWidgetManually({ _id: '1', type: 'nps' }, { d: 1 }, { rating: 10 });
    Countly.reportFeedbackWidgetManually({ _id: '2', type: 'survey' }, { d: 1 }, { a: 'b', c: 7 });
    Countly.reportFeedbackWidgetManually({ _id: '3', type: 'rating' }, { d: 1 }, null);
    Countly.reportFeedbackWidgetManually({ _id: '4', type: 'rating' }, { d: 1 }, { rating: 5 });
    const events = eq(Countly);
    expect(events.map(e => e.key)).toEqual(['[CLY]_nps', '[CLY]_survey', '[CLY]_star_rating', '[CLY]_star_rating']);
    expect(events[0].segmentation).toMatchObject({ widget_id: '1', rating: 10 });
    expect(events[1].segmentation).toMatchObject({ widget_id: '2', a: 'b', c: 7 });
    expect(events[2].segmentation).toMatchObject({ widget_id: '3', closed: 1 });
    expect(events[3].segmentation).toMatchObject({ widget_id: '4', rating: 5 });
    Countly.halt();
  });
});

describe('feedback/star-rating legacy method delegations (shim)', () => {
  const initFb = async () => {
    const Countly = wireLegacyShim({ buildClient: buildFeedbackClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    return { Countly, client };
  };

  it('recordRatingWidgetWithID delegates 1:1 to starRating.recordRating', async () => {
    const { client } = await initFb();
    const spy = vi.spyOn(client.starRating, 'recordRating');
    client.recordRatingWidgetWithID({ widget_id: 'W', rating: 3 });
    expect(spy).toHaveBeenCalledWith({ widget_id: 'W', rating: 3 });
  });

  it('reportFeedbackWidgetManually forwards all 3 args to feedback.reportFeedback', async () => {
    const { client } = await initFb();
    const spy = vi.spyOn(client.feedback, 'reportFeedback');
    client.reportFeedbackWidgetManually({ _id: 'W', type: 'nps' }, { q: [] }, { rating: 9 });
    expect(spy).toHaveBeenCalledWith({ _id: 'W', type: 'nps' }, { q: [] }, { rating: 9 });
  });

  it('present_feedback_widget forwards (widget, id, className, seg) to feedback.present', async () => {
    const { client } = await initFb();
    const spy = vi.spyOn(client.feedback, 'present').mockImplementation(() => {});
    client.present_feedback_widget({ _id: 'W', type: 'nps' }, 'host', 'cls', { a: 1 });
    expect(spy).toHaveBeenCalledWith({ _id: 'W', type: 'nps' }, 'host', 'cls', { a: 1 });
  });

  it('presentRatingWidgetWithID / initializeRatingWidgets / enableRatingWidgets + deprecated aliases delegate to star-rating', async () => {
    const { client } = await initFb();
    const present = vi.spyOn(client.starRating, 'presentRatingWidgetWithID').mockImplementation(() => {});
    const enable  = vi.spyOn(client.starRating, 'enableRatingWidgets').mockImplementation(() => {});
    const init    = vi.spyOn(client.starRating, 'initializeRatingWidgets').mockImplementation(() => {});
    const record  = vi.spyOn(client.starRating, 'recordRating').mockImplementation(() => {});

    client.presentRatingWidgetWithID('ID1');
    client.initializeRatingWidgets(['Z']);
    client.enableRatingWidgets({ popups: ['Z'] });
    client.show_feedback_popup('ID2');            // deprecated → presentRatingWidgetWithID
    client.initialize_feedback_popups(['Y']);     // deprecated → initializeRatingWidgets
    client.enable_feedback({ popups: ['Y'] });    // deprecated → enableRatingWidgets
    client.report_feedback({ widget_id: 'R', rating: 2 }); // deprecated → recordRatingWidgetWithID

    expect(present).toHaveBeenCalledWith('ID1');
    expect(present).toHaveBeenCalledWith('ID2');
    expect(init).toHaveBeenCalledWith(['Z']);
    expect(init).toHaveBeenCalledWith(['Y']);
    expect(enable).toHaveBeenCalledWith({ popups: ['Z'] });
    expect(enable).toHaveBeenCalledWith({ popups: ['Y'] });
    expect(record).toHaveBeenCalledWith({ widget_id: 'R', rating: 2 });
  });

  it('getFeedbackWidgetData adapts the plugin callback to the legacy (data, err) callback', async () => {
    const { client } = await initFb();
    vi.spyOn(client.feedback, 'getWidgetData').mockImplementation((widget, cb) => { cb({ _id: 'W', questions: [] }, null); return Promise.resolve({ _id: 'W', questions: [] }); });
    const [data, err] = await new Promise((resolve) => client.getFeedbackWidgetData({ _id: 'W', type: 'nps' }, (d, e) => resolve([d, e])));
    expect(data).toEqual({ _id: 'W', questions: [] });
    expect(err).toBeNull();

    vi.spyOn(client.feedback, 'getWidgetData').mockImplementation((widget, cb) => { cb(null, 'feedback: blocked by offline gate'); return Promise.resolve(null); });
    const [noData, failure] = await new Promise((resolve) => client.getFeedbackWidgetData({ _id: 'W', type: 'nps' }, (d, e) => resolve([d, e])));
    expect(noData).toBeNull();
    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toMatch(/offline/);
  });

  it('global Countly.* wrappers forward to the default instance', async () => {
    const { Countly, client } = await initFb();
    const enable  = vi.spyOn(client.starRating, 'enableRatingWidgets').mockImplementation(() => {});
    const present = vi.spyOn(client.starRating, 'presentRatingWidgetWithID').mockImplementation(() => {});
    const report  = vi.spyOn(client.feedback, 'reportFeedback').mockImplementation(() => {});
    Countly.enableRatingWidgets({ popups: ['Z'] });
    Countly.presentRatingWidgetWithID('ID9');
    Countly.reportFeedbackWidgetManually({ _id: 'W', type: 'nps' }, { q: [] }, { rating: 5 });
    expect(enable).toHaveBeenCalledWith({ popups: ['Z'] });
    expect(present).toHaveBeenCalledWith('ID9');
    expect(report).toHaveBeenCalledWith({ _id: 'W', type: 'nps' }, { q: [] }, { rating: 5 });
  });
});

// Bucket C: uploadUserProfilePicture is now first-class cross-platform SDK
// behavior (modern users plugin) — a multipart/form-data POST whose binary rides
// as an envelope SIDE-CHANNEL (envelope.upload). The legacy shim only delegates;
// the old `${appKey}/cly_queue` storage write is gone. getLocalQueues surfaces
// the upload in the familiar legacy {__imageUpload, imageData, ...} shape
// (toWireShape) for inspection.
describe('uploadUserProfilePicture (users plugin, cross-platform)', () => {
  it('queues an image-upload envelope (multipart side-channel) and rejects non-images', async () => {
    vi.useRealTimers();                                  // normalizeImageInput awaits Blob.arrayBuffer()
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    const txt = new Blob(['hello'], { type: 'text/plain' });
    await client.uploadUserProfilePicture(txt);          // non-image → dropped
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    png.name = 'avatar.png';
    await client.uploadUserProfilePicture(png);

    // Structured envelope: binary on the side-channel, params stay clean.
    const uploads = client.snapshotQueues().rq.filter((env) => env.upload);
    expect(uploads.length).toBe(1);                      // non-image dropped, image queued
    const env = uploads[0];
    expect(env.method).toBe('POST');                    // multipart cannot ride a GET
    expect(env.payload.user_details).toBe('{}');        // legacy parity
    expect(env.payload.device_id).toBeDefined();        // commons baked at build time
    expect(env.upload.field).toBe('user_details[picture]');
    expect(env.upload.name).toBe('avatar.png');
    expect(env.upload.type).toBe('image/png');
    expect(typeof env.upload.base64).toBe('string');
    expect(env.upload.base64.length).toBeGreaterThan(0);

    // Legacy-shape inspection via getLocalQueues (toWireShape surfaces upload).
    const wire = Countly._internals.getLocalQueues().requestQ.find((r) => r.__imageUpload === true);
    expect(wire).toBeTruthy();
    expect(wire.imageName).toBe('avatar.png');
    expect(wire.imageType).toBe('image/png');
    expect(typeof wire.imageData).toBe('string');
    expect(wire.imageData.length).toBeGreaterThan(0);
    Countly.halt();
  });
});

// Bucket B/D: legacy end_session cookie
// branch, session_update → sui mapping, prepareRequest.
describe('legacy session semantics', () => {
  const buildSessionClient = (init) => createTestClient(init).use(events()).use(sessions({ sessionCookie: true })).use(views());

  it('end_session sends a real end_session even with a live session cookie, and tears down', async () => {
    const Countly = wireLegacyShim({ buildClient: buildSessionClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.begin_session();
    vi.advanceTimersByTime(2000);
    Countly.end_session();
    const rq = client.snapshotQueues().rq;
    expect(rq.length).toBe(2);
    expect(rq[0].payload.begin_session).toBe(1);
    expect(rq[1].payload.session_duration).toBe(2);
    expect(rq[1].payload.end_session).toBe(1);
    expect(client.sessions.isActive()).toBe(false);
    Countly.halt();
  });

  it('end_session FORCED really ends (force bypasses the cookie)', async () => {
    const Countly = wireLegacyShim({ buildClient: buildSessionClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.begin_session();
    Countly.end_session(10, true);
    const rq = client.snapshotQueues().rq;
    expect(rq[1].payload.end_session).toBe(1);
    expect(rq[1].payload.session_duration).toBe(10);
    Countly.halt();
  });

  it('session_update maps to the developer session update interval', () => {
    const Countly = wireLegacyShim({ buildClient: buildSessionClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, session_update: 3 });
    expect(client.config.sessionUpdateSeconds).toBe(3);
    expect('session_update' in client.config).toBe(false);
    Countly.halt();
  });

  it('_internals.prepareRequest stamps the legacy commons and keeps extra keys', async () => {
    const Countly = wireLegacyShim({ buildClient: buildSessionClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    const req = { extraKey: 'value', app_key: null, device_id: null };
    Countly._internals.prepareRequest(req);
    expect(req.extraKey).toBe('value');
    expect(req.app_key).toBe('K');
    expect(req.device_id).toBe(client.deviceId);
    expect(req.sdk_name).toBeDefined();
    expect(req.sdk_version).toBeDefined();
    expect(req.t).toBeGreaterThanOrEqual(0);
    expect(req.t).toBeLessThanOrEqual(3);
    expect(JSON.parse(req.metrics)._ua).toBeDefined();
    expect(String(req.timestamp).length).toBe(13);
    expect(req.hour).toBeGreaterThanOrEqual(0);
    expect(req.dow).toBeGreaterThanOrEqual(0);
    Countly.halt();
  });
});

// Bucket B/E: click/scroll heatmap
// recording + the legacy track_pageview sequence
// scroll-flush → close previous view → open new view.
describe('heatmap recording + view lifecycle', () => {
  // Heatmap now routes through the clicks/scrolls plugins (composed
  // autoAttach:false, like the legacy entry); track_clicks/track_scrolls drive
  // their runtime track(parent). (Was the deleted src/legacy/heatmaps.js tracker.)
  const buildViewClient = (init) => createTestClient(init).use(events()).use(views())
    .use(clicks({ autoAttach: false })).use(scrolls({ autoAttach: false }));
  const actions = (Countly) =>
    Countly._internals.getLocalQueues().eventQ.filter(e => e.key === '[CLY]_action');

  it('track_clicks records a click action with page coords; 1s debounce; parent restriction', async () => {
    vi.useRealTimers();
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    const inside = document.createElement('div');
    const outside = document.createElement('div');
    document.body.appendChild(inside);
    document.body.appendChild(outside);
    Countly.track_clicks(inside);
    outside.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(actions(Countly).length).toBe(0);              // outside parent — ignored
    inside.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20 }));
    const recorded = actions(Countly);
    expect(recorded.length).toBe(1);
    // jsdom pins MouseEvent.pageX/pageY at 0 regardless of clientX (real
    // browsers derive them) — exact coords are asserted by the Cypress spec
    // (click_check ±2px); here assert structure.
    expect(recorded[0].segmentation.type).toBe('click');
    expect(recorded[0].segmentation.x).toEqual(expect.any(Number));
    expect(recorded[0].segmentation.y).toEqual(expect.any(Number));
    expect(recorded[0].segmentation.view).toBeDefined();
    expect(recorded[0].segmentation.domain).toBeDefined();
    inside.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 30, clientY: 30 }));
    expect(actions(Countly).length).toBe(1);              // 1s debounce
    document.body.removeChild(inside);
    document.body.removeChild(outside);
    Countly.halt();
  });

  it('track_scrolls + track_pageview: scroll flushes BEFORE the view close, registry resets per view', async () => {
    const Countly = wireLegacyShim({ buildClient: buildViewClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.track_pageview('/page1');
    Countly.track_scrolls();
    document.body.scrollTop = 500;
    window.dispatchEvent(new Event('scroll'));
    Countly.track_pageview('/page2');                     // SPA view change
    const eq = Countly._internals.getLocalQueues().eventQ;
    // [open(/page1), scroll-action, close(/page1), open(/page2)]
    expect(eq.map(e => e.key)).toEqual(['[CLY]_view', '[CLY]_action', '[CLY]_view', '[CLY]_view']);
    expect(eq[1].segmentation.type).toBe('scroll');
    expect(eq[1].segmentation.y).toBeGreaterThanOrEqual(500);
    expect(eq[2].dur).toBeDefined();                      // close of /page1
    expect(eq[2].segmentation.name).toBe('/page1');
    expect(eq[2].id).toBe(eq[0].id);                      // close REUSES the open id
    expect(eq[2].pvid).toBe('');                          // first view: no predecessor
    expect(eq[3].segmentation.name).toBe('/page2');
    expect(eq[3].pvid).toBe(eq[0].id);                    // open pvid chain
    document.body.scrollTop = 0;
    Countly.halt();
  });
});

// Bucket B/D: legacy INSTANCE
// facade — every public method lives on the object init() returns, with
// per-client userData accumulators (legacy userData is per CountlyClass);
// app-key-targeted .q items (['APP_KEY','method',...]) route
// to that instance's facade, including the dotted 'userData.<m>' form.
describe('legacy instance facade + app-key .q dispatch (multi_instance spec)', () => {
  it('userData accumulators are per instance; save() emits on the right client', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true });
    const c2 = Countly.init({ app_key: 'K2', url: 'https://t', test_mode: true });
    await c1.ready; await c2.ready;
    c1.userData.set('who', 'one');
    c2.userData.set('who', 'two');
    c1.userData.save();
    expect(c1.snapshotQueues().rq.length).toBe(1);
    expect(c2.snapshotQueues().rq.length).toBe(0);             // c2's pending NOT flushed
    expect(JSON.stringify(c1.snapshotQueues().rq[0].payload.user_details)).toContain('one');
    c2.userData.save();
    expect(JSON.stringify(c2.snapshotQueues().rq[0].payload.user_details)).toContain('two');
    // Global userData IS the default (first) instance's accumulator.
    Countly.userData.set('via', 'global');
    Countly.userData.save();
    const rq1 = c1.snapshotQueues().rq;
    expect(JSON.stringify(rq1[rq1.length - 1].payload.user_details)).toContain('global');
    Countly.halt();
  });

  it("['APP_KEY','method',...] .q items dispatch to that instance (incl. dotted userData.)", async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true, test_mode_eq: true });
    const c2 = Countly.init({ app_key: 'K2', url: 'https://t', test_mode: true, test_mode_eq: true });
    await c1.ready; await c2.ready;
    Countly.q.push(['K2', 'add_event', { key: 'targeted' }]);
    Countly.q.push(['K2', 'userData.set', 'set', 'set']);
    Countly.q.push(['K2', 'userData.save']);
    Countly.q.push(['K2', 'feedback.showNPS']);                // skipped quietly
    Countly.q.push(['NOPE', 'add_event', { key: 'lost' }]);    // unknown app key — dropped
    Countly._internals.processAsyncQueue();
    expect(Countly._internals.getLocalQueues('K1').eventQ.length).toBe(0);
    const q2 = Countly._internals.getLocalQueues('K2');
    // userData.save folds the buffered 'targeted' event into rq FIRST, then
    // ships the custom UP — the [events, user_details] async_queue contract.
    expect(q2.eventQ.length).toBe(0);
    expect(q2.requestQ.length).toBe(2);
    expect(q2.requestQ[0].events).toContain('targeted');
    expect(q2.requestQ[1].user_details).toContain('set');
    Countly.halt();
  });

  it('report_trace validates per legacy — invalid traces are dropped', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true });
    await c1.ready;
    // multi_instance fixture's trace: missing etz + apm_metrics → dropped.
    Countly.report_trace({ name: 'name', stz: 1, type: 'type' });
    c1.report_trace({ name: 'name', stz: 1, type: 'type' });
    expect(c1.snapshotQueues().rq.length).toBe(0);
    Countly.halt();
  });

  it('report_conversion/recordDirectAttribution emit campaign requests on the right instance', async () => {
    const Countly = wireLegacyShim({
      buildClient: (init) => createTestClient(init).use(events()).use(users()).use(attribution()),
    });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true });
    const c2 = Countly.init({ app_key: 'K2', url: 'https://t', test_mode: true });
    await c1.ready; await c2.ready;
    Countly.report_conversion('camp_id', 'camp_user_id');      // global → default (c1)
    c2.recordDirectAttribution('camp_id2', 'camp_user_id2');
    const rq1 = c1.snapshotQueues().rq;
    const rq2 = c2.snapshotQueues().rq;
    expect(rq1.length).toBe(1);
    expect(rq1[0].payload.campaign_id).toBe('camp_id');
    expect(rq1[0].payload.campaign_user).toBe('camp_user_id');
    expect(rq2.length).toBe(1);
    expect(rq2[0].payload.campaign_id).toBe('camp_id2');
    Countly.halt();
  });

  it('remove_consent() without args is a legacy warn-noop, not remove-all', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true, require_consent: true });
    await c1.ready;
    Countly.add_consent('events');
    Countly.remove_consent();                                  // no-arg: must NOT remove anything
    expect(Countly.check_consent('events')).toBe(true);
    Countly.halt();
  });
});

// Bucket A: cross-tab storage sync.
// Legacy entry routes window 'storage'
// events by `${...}/${appKey}/${key}` to the matching instance; the cly_id
// case assigns the RAW event value — '' and null included —
// RAM-only: no persistence write (the other tab owns storage) and no
// DEVICE_ID_CHANGED side effects.
describe('cross-tab storage change (storage_change spec,)', () => {
  const fire = (key, newValue) =>
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }));

  it('numeric device_id init coerces to string; cly_id events override RAM-only (incl. "" and null)', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, device_id: 0 });
    await client.ready;
    expect(Countly.get_device_id()).toBe('0');
    const idChanged = vi.fn();
    client.onDeviceIdChanged?.(idChanged);
    fire('K/cly_id', '123');
    expect(Countly.get_device_id()).toBe('123');
    fire('K/cly_id', '');
    expect(Countly.get_device_id()).toBe('');
    fire('K/cly_id', null);
    expect(Countly.get_device_id()).toBe(null);
    expect(idChanged).not.toHaveBeenCalled();          // RAM-only: no change events
    Countly.halt();
  });

  it('a device ID and type another tab stored are adopted, without change events (countly-sdk-web parity)', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    const idChanged = vi.fn();
    client.onDeviceIdChanged?.(idChanged);
    fire('K/cly_id', 'tab-b-user');
    fire('K/cly_id_type', '0');
    expect(Countly.get_device_id()).toBe('tab-b-user');
    expect(Countly.get_device_id_type()).toBe(0);
    fire('OTHER/cly_id', 'someone-else');
    fire('ns/K/cly_id', 'another namespace');
    expect(Countly.get_device_id()).toBe('tab-b-user');
    expect(idChanged).not.toHaveBeenCalled();
    Countly.halt();
  });

  it('routes by app key — other instances untouched; unknown app keys / keys ignored', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true, device_id: 0 });
    const c2 = Countly.init({ app_key: 'K2', url: 'https://t', test_mode: true, device_id: -1 });
    await c1.ready; await c2.ready;
    expect(c1.get_device_id()).toBe('0');              // instance facade alias
    expect(c2.get_device_id()).toBe('-1');
    fire('K1/cly_id', 'X');
    expect(c1.get_device_id()).toBe('X');
    expect(c2.get_device_id()).toBe('-1');
    expect(() => fire('NOPE/cly_id', 'Y')).not.toThrow();       // unknown app key
    expect(() => fire('K1/cly_unknown', 'Z')).not.toThrow();    // unbridged key
    expect(c1.get_device_id()).toBe('X');
    Countly.halt();
  });

  it('instance user_details() emits one request under THAT instance with its current id', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const c1 = Countly.init({ app_key: 'K1', url: 'https://t', test_mode: true });
    const c2 = Countly.init({ app_key: 'K2', url: 'https://t', test_mode: true, device_id: -1 });
    await c1.ready; await c2.ready;
    fire('K1/cly_id', 'tab-id');
    c1.user_details({ name: 'N1' });
    c2.user_details({ name: 'N2' });
    c1.userData.save();
    c2.userData.save();
    const rq1 = c1.snapshotQueues().rq;
    const rq2 = c2.snapshotQueues().rq;
    expect(rq1.length).toBe(1);
    expect(rq2.length).toBe(1);
    expect(JSON.stringify(rq1[0].payload.user_details)).toContain('N1');
    expect(JSON.stringify(rq2[0].payload.user_details)).toContain('N2');
    Countly.halt();
  });
});

// Bucket A: track_clicks/track_scrolls
// must exist on the legacy surface (attach DOM listeners that
// record [CLY]_action events). The heatmap recording itself is NOT
// implemented yet — these are documented
// no-op stubs until then, asserted callable pre- and post-init.
describe('track_clicks/track_scrolls stubs (namespace spec)', () => {
  it('exist and are safe no-ops before and after init', async () => {
    const Countly = wireLegacyShim({ buildClient });
    expect(() => Countly.track_clicks()).not.toThrow();
    expect(() => Countly.track_scrolls()).not.toThrow();
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    expect(() => Countly.track_clicks()).not.toThrow();
    expect(() => Countly.track_scrolls()).not.toThrow();
    // stubs must not enqueue anything
    const { eventQ, requestQ } = Countly._internals.getLocalQueues();
    expect(eventQ.length).toBe(0);
    expect(requestQ.length).toBe(0);
    Countly.halt();
  });
});

// Bucket A: get_remote_config. Legacy
// — no arg returns the whole stored RC object ({} when nothing
// fetched), a key returns that key's value (undefined when absent).
describe('get_remote_config (integration spec)', () => {
  const buildRcClient = (init) => createTestClient(init).use(events()).use(remoteConfig());

  it('returns {} when nothing fetched and undefined for an absent key', async () => {
    const Countly = wireLegacyShim({ buildClient: buildRcClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    expect(Countly.get_remote_config()).toEqual({});
    expect(Countly.get_remote_config('missing')).toBeUndefined();
    Countly.halt();
  });

  it('is a safe no-op (undefined) before init', () => {
    const Countly = wireLegacyShim({ buildClient: buildRcClient });
    expect(Countly.get_remote_config()).toBeUndefined();
    expect(Countly.get_remote_config('k')).toBeUndefined();
  });
});

// Bucket A: track_errors → auto crash
// reporting. Legacy installs window error/unhandledrejection
// handlers; the crashes plugin owns that via enableCrashReporting() (and
// auto-detaches on destroy, so halt() can't leak handlers across tests).
describe('track_errors (crashes spec)', () => {
  const buildCrashClient = (init) => createTestClient(init).use(events()).use(crashes());

  it('delegates to crashes.enableCrashReporting on the default instance', async () => {
    const Countly = wireLegacyShim({ buildClient: buildCrashClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    const spy = vi.spyOn(client.crashes, 'enableCrashReporting');
    Countly.track_errors();
    expect(spy).toHaveBeenCalledTimes(1);
    Countly.halt();
  });

  it('is a safe no-op before init', () => {
    const Countly = wireLegacyShim({ buildClient: buildCrashClient });
    expect(() => Countly.track_errors()).not.toThrow();
  });
});

// Bucket A: the timed-event trio. Legacy
// surface: start_event(key), cancel_event(key)→boolean
// End_event(string|object) (string form wraps to
// { key }, and a VALID end routes through add_event — so the q-drain +
// pending-UP flush ordering applies only when a timer actually existed).
describe('timed events (events spec)', () => {
  it('start_event/end_event emit one event with dur (seconds)', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('timed');
    vi.advanceTimersByTime(3000);
    Countly.end_event({ key: 'timed', count: 1, segmentation: { country: 'Tahiti' } });
    const { eventQ } = Countly._internals.getLocalQueues();
    expect(eventQ.length).toBe(1);
    expect(eventQ[0].key).toBe('timed');
    expect(eventQ[0].dur).toBe(3);
    expect(eventQ[0].segmentation).toEqual({ country: 'Tahiti' });
    Countly.halt();
  });

  it('end_event accepts a bare string key (legacy wraps to { key })', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('strkey');
    vi.advanceTimersByTime(1000);
    Countly.end_event('strkey');
    const { eventQ } = Countly._internals.getLocalQueues();
    expect(eventQ.length).toBe(1);
    expect(eventQ[0].key).toBe('strkey');
    expect(eventQ[0].dur).toBe(1);
    Countly.halt();
  });

  it('cancel_event returns true on a live timer and end_event then no-ops', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('timed');
    expect(Countly.cancel_event('timed')).toBe(true);
    Countly.end_event({ key: 'timed' });
    expect(Countly._internals.getLocalQueues().eventQ.length).toBe(0);
    Countly.halt();
  });

  it('cancel_event returns false for wrong/empty keys and leaves the timer alive', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('timed');
    expect(Countly.cancel_event('false_key')).toBe(false);
    expect(Countly.cancel_event()).toBe(false);
    vi.advanceTimersByTime(2000);
    Countly.end_event({ key: 'timed' });
    expect(Countly._internals.getLocalQueues().eventQ.length).toBe(1);
    Countly.halt();
  });

  it('duplicate start_event keeps the ORIGINAL start time (web legacy, NOT last-write-wins)', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('timed');
    vi.advanceTimersByTime(2000);
    Countly.start_event('timed');               // legacy warns + keeps original
    vi.advanceTimersByTime(1000);
    Countly.end_event({ key: 'timed' });
    const { eventQ } = Countly._internals.getLocalQueues();
    expect(eventQ.length).toBe(1);
    expect(eventQ[0].dur).toBe(3);              // from the FIRST start
    Countly.halt();
  });

  it('a VALID end_event flushes pending userData first (routes through add_event); an invalid one does not', async () => {
    const Countly = wireLegacyShim({ buildClient: buildFullClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    Countly.start_event('timed');
    Countly.userData.set('plan', 'pro');
    Countly.end_event({ key: 'no_such_timer' });            // invalid: no flush
    expect(client.snapshotQueues().rq.length).toBe(0);
    Countly.end_event({ key: 'timed' });                    // valid: UP flush precedes
    const rq = client.snapshotQueues().rq;
    expect(rq.length).toBe(1);
    expect(JSON.stringify(rq[0].payload.user_details)).toContain('pro');
    Countly.halt();
  });
});

describe('a queued call that throws (countly-sdk-web 26.8.0 parity)', () => {
  it('is skipped with an error log and health check code e901, and the later queued calls still run', async () => {
    const lines = [];
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient({ ...init, logger: (msg, level) => lines.push([level, msg]) }).use(events()) });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, test_mode_eq: true });
    await client.ready;
    const code = vi.spyOn(client._internals.logger, 'code');
    Countly.q.push(() => { throw new Error('boom'); });
    Countly.q.push(['add_event', { key: 'after-the-throw' }]);
    Countly._internals.processAsyncQueue();
    expect(lines.some(([level, message]) => level === 'error' && /processAsyncQueue/.test(message))).toBe(true);
    expect(code).toHaveBeenCalledWith('e901');
    expect(Countly._internals.getLocalQueues().eventQ.map((e) => e.key)).toContain('after-the-throw');
    Countly.halt();
  });
});
