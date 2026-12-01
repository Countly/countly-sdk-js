import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

const NOW = 1716800000000;
const sessionRequests = (client) => client.snapshotQueues().rq.map((r) => r.payload).filter((p) => p.begin_session || p.session_duration !== undefined);
const updates = (client) => sessionRequests(client).filter((p) => p.session_duration !== undefined && !p.end_session);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(NOW)); });
afterEach(() => { vi.useRealTimers(); });

describe('manual session control (guide § Sessions, enableManualSessionControl)', () => {
  it('the SDK sends no session update by itself', async () => {
    const client = createTestClient().use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(updates(client)).toEqual([]);
    client.sessions.update();
    expect(updates(client).map((p) => p.session_duration)).toEqual([130]);
  });
});

describe('hybrid mode (guide § Sessions, enableManualSessionControlHybridMode)', () => {
  it('the SDK sends the session updates on the update timer', async () => {
    const client = createTestClient({ manualSessionControlHybridMode: true }).use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(updates(client).length).toBe(2);
  });

  it('the app\'s updateSession is ignored with a warning', async () => {
    const lines = [];
    const client = createTestClient({ manualSessionControlHybridMode: true, logger: (message, level) => lines.push([level, message]) })
      .use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(10_000);
    client.sessions.update();
    expect(updates(client)).toEqual([]);
    expect(lines.some(([level, message]) => level === 'warn' && /updateSession, .*hybrid/.test(message))).toBe(true);
  });

  it('never begins a session by itself, also when the session cookie expired', async () => {
    const storage = memoryStorage();
    const client = createTestClient({ storage, manualSessionControlHybridMode: true })
      .use(events()).use(sessions({ sessionCookie: true, inactivityMin: 0 }));
    await client.ready;
    client.sessions.begin();
    await storage.set('countly:TEST_KEY:cly_session', String(Math.floor(NOW / 1000) - 1));
    await vi.advanceTimersByTimeAsync(61_000);
    expect(sessionRequests(client).filter((p) => p.begin_session).length).toBe(1);
    expect(updates(client).length).toBe(1);
  });
});

describe('session time and the device clock (guide § Sessions, General Information: monotonic clock)', () => {
  it('a clock set back during the session does not shorten it', async () => {
    const client = createTestClient().use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(30_000);
    vi.setSystemTime(Date.now() - 3600_000);
    await vi.advanceTimersByTimeAsync(30_000);
    client.sessions.end();
    const end = sessionRequests(client).find((p) => p.end_session);
    expect(end.session_duration).toBe(60);
  });

  it('a clock set forward during the session does not lengthen it', async () => {
    const client = createTestClient().use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(10_000);
    vi.setSystemTime(Date.now() + 3600_000);
    await vi.advanceTimersByTimeAsync(10_000);
    client.sessions.end();
    const end = sessionRequests(client).find((p) => p.end_session);
    expect(end.session_duration).toBe(20);
  });
});
