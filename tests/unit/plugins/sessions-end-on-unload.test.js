import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests, memoryStorage } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

const T0 = 1716800000000;
beforeEach(() => freezeTime(T0));
afterEach(() => vi.useRealTimers());

// No-op heartbeat + disabled inactivity so duration math is isolated (same
// convention as tests/unit/parity/hidden-tab-duration.test.js).
const quietTimers = { setInterval: () => 0, clearInterval: () => {}, inactivityMin: 0 };

// Injected window/document that capture listeners and let us fire them by type.
function fakeTargets() {
  const added = [];
  const removed = [];
  const base = () => ({
    addEventListener: (type, fn) => added.push({ type, fn }),
    removeEventListener: (type, fn) => removed.push({ type, fn }),
  });
  const win = base();
  const doc = Object.assign(base(), { hidden: false, hasFocus: () => true });
  const fire = (type, event) => { for (const l of added) if (l.type === type) l.fn(event); };
  return { win, doc, added, removed, fire };
}

describe('sessions — auto-end on terminal page dismissal', () => {
  it('without the session cookie, ends the session on terminal pagehide (persisted=false) and persists the queue', async () => {
    const { win, doc, fire } = fakeTargets();
    const client = createTestClient().use(sessions({ ...quietTimers, sessionCookie: false, windowTarget: win, documentTarget: doc }));
    await client.flush();
    const persistSpy = vi.spyOn(client, '_persistQueuesNow');
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(5_000); // 5 s visible

    fire('pagehide', { persisted: false });

    expect(persistSpy).toHaveBeenCalledTimes(1);
    expect(client.sessions.isActive()).toBe(false);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent.at(-1).payload).toMatchObject({ end_session: 1, session_duration: 5 });
  });

  it('with sessionCookie enabled, terminal pagehide emits a session_duration extension (not end_session)', async () => {
    const storage = memoryStorage();
    const { win, doc, fire } = fakeTargets();
    const client = createTestClient({ storage })
      .use(sessions({ ...quietTimers, sessionCookie: true, windowTarget: win, documentTarget: doc }));
    await client.flush();
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(7_000);

    fire('pagehide', { persisted: false });
    await client.flush();

    const last = inspectRequests(client.config.transport).sent.at(-1).payload;
    expect(last).toMatchObject({ session_duration: 7 });
    expect(last.end_session).toBeUndefined();
    expect(client.sessions.isActive()).toBe(false);
  });

  it('bfcache pagehide (persisted=true) sends the time without ending the session; pageshow continues it', async () => {
    const { win, doc, fire } = fakeTargets();
    const client = createTestClient().use(sessions({ ...quietTimers, windowTarget: win, documentTarget: doc }));
    await client.flush();
    const persistSpy = vi.spyOn(client, '_persistQueuesNow');
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(3_000);

    fire('pagehide', { persisted: true }); // entering bfcache

    expect(persistSpy).toHaveBeenCalled();
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.at(-1).payload).toMatchObject({ session_duration: 3 });
    expect(inspectRequests(client.config.transport).sent.some(r => r.payload.end_session === 1)).toBe(false);

    fire('pageshow', { persisted: true }); // restored
    expect(client.sessions.isActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    client.sessions.end();
    await client.flush();
    // the 3 s before are sent already; the time in between does not count
    expect(inspectRequests(client.config.transport).sent.at(-1).payload)
      .toMatchObject({ end_session: 1, session_duration: 2 });
    expect(inspectRequests(client.config.transport).sent.filter(r => r.payload.begin_session === 1)).toHaveLength(1);
  });

  it('does not double-end when a blur (pause) precedes terminal pagehide', async () => {
    const { win, doc, fire } = fakeTargets();
    const client = createTestClient().use(sessions({ ...quietTimers, sessionCookie: false, windowTarget: win, documentTarget: doc }));
    await client.flush();
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(4_000);

    doc.hasFocus = () => false;             // page loses focus
    fire('blur', {});                       // pause at 4 s
    fire('pagehide', { persisted: false }); // terminal end
    fire('pagehide', { persisted: false }); // duplicate must no-op
    await client.flush();

    const ends = inspectRequests(client.config.transport).sent.filter(r => r.payload.end_session === 1);
    expect(ends).toHaveLength(1);
    expect(ends[0].payload.session_duration).toBe(4); // hidden time excluded
  });

  it('attaches no pagehide listener on a non-browser host (no window.addEventListener)', async () => {
    const client = createTestClient().use(sessions({ ...quietTimers, windowTarget: {}, documentTarget: {} }));
    await client.flush();
    client.sessions.begin();
    client.sessions.end(9);
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.at(-1).payload)
      .toMatchObject({ end_session: 1, session_duration: 9 });
  });
});
