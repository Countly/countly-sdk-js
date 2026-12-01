import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

// Whole-second epoch so floored-seconds diffs are exact.
const T0 = 1716800000000;

beforeEach(() => freezeTime(T0));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Remove the own-property `hidden` shadow installed over happy-dom's
  // Document.prototype getter by the visibilitychange test (no-op otherwise).
  delete document.hidden;
});

// Drive the legacy onchange predicate (document.hidden || !document.hasFocus())
// through real DOM events. happy-dom's document.hasFocus() returns true by
// default (activeElement falls back to <body>), so stubbing hasFocus is enough
// to flip the predicate; `hidden` stays false (prototype getter).
function goHidden() {
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  window.dispatchEvent(new Event('blur'));
}
function goVisible() {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  window.dispatchEvent(new Event('focus'));
}

// No-op heartbeat timers + disabled inactivity auto-end so duration math is
// isolated from the 500 ms heartbeat tick (same injection convention as
// tests/unit/plugins/sessions.test.js).
const quietTimers = { setInterval: () => 0, clearInterval: () => {}, inactivityMin: 0 };

describe('sessions pause duration while hidden', () => {
  it('end_session duration excludes time spent hidden (blur -> focus)', async () => {
    const client = createTestClient().use(sessions(quietTimers));
    await client.flush();
    client.sessions.begin();

    await vi.advanceTimersByTimeAsync(3_000);  // 3 s visible
    goHidden();
    await vi.advanceTimersByTimeAsync(60_000); // 60 s hidden — must not count
    goVisible();
    await vi.advanceTimersByTimeAsync(2_000);  // 2 s visible

    client.sessions.end();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[0].payload).toMatchObject({ begin_session: 1 });
    expect(sent[1].payload).toMatchObject({ end_session: 1, session_duration: 5 });
  });

  it('computed update() while hidden reports only the pre-hide accumulator', async () => {
    const client = createTestClient().use(sessions(quietTimers));
    await client.flush();
    client.sessions.begin();

    await vi.advanceTimersByTimeAsync(4_000);  // 4 s visible
    goHidden();
    await vi.advanceTimersByTimeAsync(30_000); // 30 s hidden

    client.sessions.update();                  // explicit computed extension
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(2);
    expect(sent[1].payload).toMatchObject({ session_duration: 4 });
  });

  it('heartbeat sends no extensions while hidden (legacy #trackTime gate)', async () => {
    // Real (fake-timer-driven) 500 ms heartbeat; default sui is 60 s
    // (SBS_DEFAULTS in src/core/behavior-settings.js).
    const client = createTestClient().use(sessions({ inactivityMin: 0 }));
    await client.flush();
    client.sessions.begin();

    goHidden();
    await vi.advanceTimersByTimeAsync(130_000); // > 2x sui while hidden
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    // Only begin_session — no session_duration extensions while hidden.
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ begin_session: 1 });
  });

  it('pauses via the visibilitychange listener when document.hidden is true', async () => {
    const client = createTestClient().use(sessions(quietTimers));
    await client.flush();
    client.sessions.begin();

    await vi.advanceTimersByTimeAsync(2_000);  // 2 s visible
    // Shadow happy-dom's prototype getter on the instance (configurable so
    // the afterEach `delete document.hidden` restores the prototype getter).
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(50_000); // 50 s hidden

    client.sessions.end();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[1].payload).toMatchObject({ end_session: 1, session_duration: 2 });
  });

  it('accumulates visible segments across repeated hide/show cycles', async () => {
    const client = createTestClient().use(sessions(quietTimers));
    await client.flush();
    client.sessions.begin();

    await vi.advanceTimersByTimeAsync(2_000);  // +2 s visible
    goHidden();
    await vi.advanceTimersByTimeAsync(40_000);
    goVisible();
    await vi.advanceTimersByTimeAsync(3_000);  // +3 s visible
    goHidden();
    await vi.advanceTimersByTimeAsync(40_000);
    goVisible();
    await vi.advanceTimersByTimeAsync(1_000);  // +1 s visible

    client.sessions.end();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[1].payload).toMatchObject({ end_session: 1, session_duration: 6 });
  });

  it('attaches the legacy listener set on injected targets and detaches on destroy', async () => {
    const added = [];
    const removed = [];
    const fakeWin = {
      addEventListener:    (type, fn) => added.push({ type, fn }),
      removeEventListener: (type, fn) => removed.push({ type, fn }),
    };
    const fakeDoc = {
      hidden: false,
      hasFocus: () => true,
      addEventListener:    (type, fn) => added.push({ type, fn }),
      removeEventListener: (type, fn) => removed.push({ type, fn }),
    };
    const client = createTestClient()
      .use(sessions({ ...quietTimers, windowTarget: fakeWin, documentTarget: fakeDoc }));
    await client.flush();

    expect(added.map((l) => l.type).sort())
      .toEqual(['blur', 'focus', 'pagehide', 'pageshow', 'visibilitychange']);

    await client.destroy();

    expect(removed.map((l) => l.type).sort())
      .toEqual(['blur', 'focus', 'pagehide', 'pageshow', 'visibilitychange']);
    // The exact same handler references were detached.
    expect(removed.every((r) => added.some((a) => a.type === r.type && a.fn === r.fn))).toBe(true);
  });

  it('no-ops without a usable window target (non-browser hosts keep wall-clock durations)', async () => {
    // A target without addEventListener models node/edge hosts (the resolver
    // is `opts.windowTarget ?? window`, so explicit null would fall back to
    // the happy-dom window — an addEventListener-less object is the
    // injectable non-browser stand-in, mirroring the orientation plugin's
    // `!target || typeof target.addEventListener !== 'function'` guard).
    const client = createTestClient()
      .use(sessions({ ...quietTimers, windowTarget: {}, documentTarget: {} }));
    await client.flush();
    client.sessions.begin();

    goHidden();                                // no listeners — must not pause
    await vi.advanceTimersByTimeAsync(10_000);

    client.sessions.end();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent[1].payload).toMatchObject({ end_session: 1, session_duration: 10 });
  });

  it('a new begin() after end() starts with a clean accrual state', async () => {
    const client = createTestClient().use(sessions(quietTimers));
    await client.flush();
    client.sessions.begin();

    await vi.advanceTimersByTimeAsync(2_000);  // 2 s visible
    goHidden();                                // accumulator now holds 2 s
    client.sessions.end();                     // ends while paused: sends 2
    goVisible();
    client.sessions.begin();                   // fresh session, clean state
    await vi.advanceTimersByTimeAsync(7_000);
    client.sessions.end();
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(4);
    expect(sent[1].payload).toMatchObject({ end_session: 1, session_duration: 2 });
    expect(sent[3].payload).toMatchObject({ end_session: 1, session_duration: 7 });
  });
});
