import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { views } from '../../../src/plugins/views/index.js';

// Shim track_sessions wires window activity listeners
// (mousemove/click/keydown/scroll, passive, debounced >=1s) that call
// client.sessions.recordActivity(), detached on destroy AND halt. The
// sessions plugin keeps its end-on-inactivity model (recordActivity()
// re-arms the inactivity setTimeout). This suite targets the observable
// shim surface: the recordActivity() call on activity, the >=1s debounce,
// the session staying alive past the inactivity window when activity
// continues, and listener teardown on halt.
describe('track_sessions activity listeners (shim)', () => {
  // inactivityMin: 1 → 60_000 ms inactivity window so fake-timer advances
  // exercise the end-on-inactivity timer deterministically.
  const buildActivityClient = (init) =>
    createTestClient(init).use(events()).use(sessions({ inactivityMin: 1 })).use(views());

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1716800000000);
  });
  afterEach(() => vi.useRealTimers());

  it('dispatching window activity calls client.sessions.recordActivity() (debounced >=1s)', async () => {
    const Countly = wireLegacyShim({ buildClient: buildActivityClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    const spy = vi.spyOn(client.sessions, 'recordActivity');
    Countly.track_sessions();

    // Two dispatches inside the same 1s window collapse to a single call.
    window.dispatchEvent(new Event('mousemove'));
    window.dispatchEvent(new Event('mousemove'));
    expect(spy).toHaveBeenCalledTimes(1);

    // Advance >=1s, the debounce re-opens and a fresh event records again.
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('click'));
    expect(spy).toHaveBeenCalledTimes(2);

    spy.mockRestore();
    Countly.halt();
  });

  it('continued activity keeps the session alive past the inactivity window', async () => {
    const Countly = wireLegacyShim({ buildClient: buildActivityClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.track_sessions(); // begin_session() + activity listeners

    // 40s in (within the 60s window), real user activity arrives.
    vi.advanceTimersByTime(40_000);
    window.dispatchEvent(new Event('keydown'));
    // 40s more (80s total elapsed, only 40s since the last activity).
    vi.advanceTimersByTime(40_000);

    expect(client.sessions.isActive()).toBe(true);
    const rq = client.snapshotQueues().rq;
    expect(rq.some((r) => r.payload.end_session === 1)).toBe(false);
    Countly.halt();
  });

  it('listeners detach on halt — activity after halt does not call recordActivity()', async () => {
    const Countly = wireLegacyShim({ buildClient: buildActivityClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.track_sessions();
    const spy = vi.spyOn(client.sessions, 'recordActivity');

    Countly.halt(); // per-instance client.halt() → BusEvent.HALT → detach

    window.dispatchEvent(new Event('mousemove'));
    vi.advanceTimersByTime(2000);
    window.dispatchEvent(new Event('scroll'));
    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
  });
});
