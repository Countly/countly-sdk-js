import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests, memoryStorage } from '../../../src/testing/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1716800000000);
});
afterEach(() => vi.useRealTimers());

describe('sessions extras (cross-tab read-back, flush ordering, deferred begin)', () => {
  // ---- (b) flush ordering: cookie-branch end_session flushes pending userData BEFORE the asUpdate extension ----
  it('shim end_session flushes pending userData before the end_session request', async () => {
    const buildClient = (init) => createTestClient(init).use(sessions({ sessionCookie: true })).use(events()).use(users());
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', use_session_cookie: true });
    await client.ready;
    await client.flush();

    Countly.begin_session();
    // Accumulate pending custom userData WITHOUT calling save(): legacy
    // userData.set() only BUFFERS into pendingCustom; the flush is supposed
    // to happen INSIDE end_session. Do NOT call Countly.userData.save()
    // here — that would flush immediately and the ordering assertion would
    // pass even against the unfixed code (making the test invalid).
    Countly.userData.set('level', 9);
    Countly.end_session(7);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    // request-builder.build keeps user_details as a plain OBJECT on the
    // payload (it is only serialized to a wire string at send time), so the
    // fakeTransport-cloned payload exposes `user_details.custom` directly —
    // inspect the object, not a JSON string.
    const customIdx = sent.findIndex((r) => r.payload.user_details && typeof r.payload.user_details === 'object' && r.payload.user_details.custom !== undefined);
    const endIdx = sent.findIndex((r) => r.payload.session_duration === 7 && r.payload.end_session === 1);
    expect(customIdx).toBeGreaterThanOrEqual(0);
    expect(endIdx).toBeGreaterThanOrEqual(0);
    expect(customIdx).toBeLessThan(endIdx);
  });

  // ---- (a) cross-tab read-back: an expired cly_session cookie restarts the session on the next heartbeat tick ----
  it('re-reads cly_session on the heartbeat tick and re-begins when another tab expired it', async () => {
    const storage = memoryStorage();
    const appKey = 'TEST_KEY';
    // Simulate a sibling tab that already expired the cookie: epoch seconds in the past.
    await storage.set(`countly:${appKey}:cly_session`, String(Math.floor(1716800000000 / 1000) - 1));

    const ticks = [];
    let nextHandle = 1;
    const setIntervalFn   = (cb, ms) => { const h = nextHandle++; ticks.push({ handle: h, ms, cb, alive: true }); return h; };
    const clearIntervalFn = (h) => { const slot = ticks.find((t) => t.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({ storage, manualSessionControl: false }).use(sessions({
      sessionCookie: true,
      setInterval: setIntervalFn,
      clearInterval: clearIntervalFn,
      inactivityMin: 0,
    }));
    await client.ready;
    await client.flush();

    // begin() refreshes cly_session to a LIVE expiry (persistSessionCookie),
    // so re-seed the EXPIRED value here to model a sibling tab that lapsed it
    // DURING this tab's live session — the read-back must observe THAT.
    await storage.set(`countly:${appKey}:cly_session`, String(Math.floor(1716800000000 / 1000) - 1));
    // Drop the initial begin_session so we only count the read-back-triggered restart.
    const before = inspectRequests(client.config.transport).sentExcludingConsent().length;

    // Advance the wall clock past `sui` (default 60 s) so the tick's
    // `elapsed > sui` gate opens and extendOrRestart() actually runs; the
    // expired cookie then forces a begin() instead of an extension.
    vi.advanceTimersByTime(120_000);
    const liveTick = ticks.find((t) => t.alive);
    expect(liveTick).toBeDefined();
    liveTick.cb();
    // The cookie read is async (ctx.storage.get returns a Promise); let the .then() chain settle.
    await Promise.resolve();
    await Promise.resolve();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const restart = sent.slice(before).filter((r) => r.payload.begin_session === 1);
    expect(restart.length).toBe(1);
  });

  // ---- (a') cross-tab read-back vs the STALE init snapshot: a session that was LIVE at
  // init (cfg.initialSessionExpiry in the future, the one-time snapshot the legacy entry
  // pre-resolves) must STILL emit a real begin_session when a sibling tab expires the LIVE
  // cookie mid-session. Reproduces the production UMD path the other (a) test misses:
  // createTestClient leaves initialSessionExpiry undefined, so its begin() never reaches the
  // resume branch. Here begin()'s resume guard would read the still-future stale snapshot and
  // silently RESUME (SESSION_BEGAN + cookie refresh, NO begin_session) — under-counting the
  // cross-tab restart. extendOrRestart() already read the LIVE cookie and saw it expired, so
  // begin() must do a REAL begin_session (legacy re-reads the live cookie inside
  // begin_session, so legacy emits one here).
  it('forces a real begin_session on a cross-tab expiry even when the init snapshot says the session was live', async () => {
    const storage = memoryStorage();
    const appKey = 'TEST_KEY';
    const nowS = Math.floor(1716800000000 / 1000);
    // Session was LIVE at init: seed a live cookie AND the one-time future snapshot.
    await storage.set(`countly:${appKey}:cly_session`, String(nowS + 9999));

    const ticks = [];
    let nextHandle = 1;
    const setIntervalFn   = (cb, ms) => { const h = nextHandle++; ticks.push({ handle: h, ms, cb, alive: true }); return h; };
    const clearIntervalFn = (h) => { const slot = ticks.find((t) => t.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({
      storage,
      manualSessionControl: false,
      // The STALE one-time snapshot the legacy entry pre-resolves once at init and never
      // refreshes — a future epoch because the session was live when this tab loaded.
      initialSessionExpiry: nowS + 9999,
    }).use(sessions({
      sessionCookie: true,
      setInterval: setIntervalFn,
      clearInterval: clearIntervalFn,
      inactivityMin: 0,
    }));
    await client.ready;
    await client.flush();

    // Live-at-init begin: takes the legitimate resume branch (no begin_session, arms timer).
    expect(inspectRequests(client.config.transport).sentExcludingConsent()
      .some((r) => r.payload.begin_session === 1)).toBe(false);

    // A sibling tab expires the LIVE cookie mid-session.
    await storage.set(`countly:${appKey}:cly_session`, String(nowS - 1));
    const before = inspectRequests(client.config.transport).sentExcludingConsent().length;

    // Heartbeat tick past sui → extendOrRestart() reads the now-expired cookie and re-begins.
    vi.advanceTimersByTime(120_000);
    const liveTick = ticks.find((t) => t.alive);
    expect(liveTick).toBeDefined();
    liveTick.cb();
    await Promise.resolve();
    await Promise.resolve();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const restart = sent.slice(before).filter((r) => r.payload.begin_session === 1);
    // The stale future snapshot must NOT make begin() silently resume — a real begin_session
    // must hit the wire (match).
    expect(restart.length).toBe(1);
  });

  it('does NOT re-begin on the heartbeat tick when the cly_session cookie is still live', async () => {
    const storage = memoryStorage();
    const appKey = 'TEST_KEY';
    // Live cookie: far in the future.
    await storage.set(`countly:${appKey}:cly_session`, String(Math.floor(1716800000000 / 1000) + 9999));

    const ticks = [];
    let nextHandle = 1;
    const setIntervalFn   = (cb, ms) => { const h = nextHandle++; ticks.push({ handle: h, ms, cb, alive: true }); return h; };
    const clearIntervalFn = (h) => { const slot = ticks.find((t) => t.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({ storage, manualSessionControl: false }).use(sessions({
      sessionCookie: true,
      setInterval: setIntervalFn,
      clearInterval: clearIntervalFn,
      inactivityMin: 0,
    }));
    await client.ready;
    await client.flush();
    const before = inspectRequests(client.config.transport).sentExcludingConsent().length;

    // Advance wall clock past sui so the tick WOULD extend, then fire it.
    vi.advanceTimersByTime(120_000);
    const liveTick = ticks.find((t) => t.alive);
    liveTick.cb();
    await Promise.resolve();
    await Promise.resolve();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const after = sent.slice(before);
    // Live cookie → no restart; the tick takes the normal extension path.
    expect(after.some((r) => r.payload.begin_session === 1)).toBe(false);
    expect(after.some((r) => r.payload.session_duration !== undefined)).toBe(true);
  });

  // ---- (c) deferred begin: a consent-gated begin() is replayed on the sessions consent grant ----
  it('ignores a manual begin() without sessions consent; a later grant begins nothing (guide § Conventions, Consent)', async () => {
    const client = createTestClient({ requireConsent: true }).use(sessions());
    await client.ready;
    await client.flush();

    client.sessions.begin();
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    client.giveConsent('sessions');
    await vi.advanceTimersByTimeAsync(1);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    const begins = sent.filter((r) => r.payload.begin_session === 1);
    expect(begins).toHaveLength(0);
  });

  it('does NOT defer when begin() is blocked by an SBS gate (not consent)', async () => {
    const client = createTestClient({ behaviorSettings: { c: { st: false } } }).use(sessions());
    await client.ready;
    await client.flush();

    // SBS-gated (st=false), consent NOT required → must NOT defer.
    client.sessions.begin();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);

    // A later sessions consent grant must not replay an SBS-gated begin.
    client.giveConsent('sessions');
    await vi.advanceTimersByTimeAsync(1);
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent().filter((r) => r.payload.begin_session === 1)).toHaveLength(0);
  });

  // ---- (c') deferred-begin timer is tracked + cleared on destroy ----
  // The consent-grant replay schedules api.begin() on a 0ms timer. If the client is
  // destroyed in that window the timer must be cleared so begin() never fires into a
  // torn-down client (reviewer-flagged untracked-timer leak).
  it('clears the deferred-begin replay timer on destroy so begin() does not fire post-teardown', async () => {
    const timers = [];
    let nextHandle = 1;
    const setTimeoutFn   = (cb, ms) => { const h = nextHandle++; timers.push({ handle: h, ms, cb, alive: true }); return h; };
    const clearTimeoutFn = (h) => { const slot = timers.find((t) => t.handle === h); if (slot) slot.alive = false; };

    const client = createTestClient({ requireConsent: true, manualSessionControl: false }).use(sessions({ setTimeout: setTimeoutFn, clearTimeout: clearTimeoutFn }));
    await client.ready;
    await client.flush();

    // Automatic session tracking waits for the consent.
    // Grant consent → the replay is scheduled on a 0ms timer (NOT yet fired — we control it).
    client.giveConsent('sessions');
    const deferred = timers.find((t) => t.ms === 0 && t.alive);
    expect(deferred).toBeDefined();

    // Destroy BEFORE the timer fires → onDestroy must clear it, so the
    // scheduled api.begin() never runs against the torn-down client.
    await client.destroy();
    expect(deferred.alive).toBe(false);
  });
});
