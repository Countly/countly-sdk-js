import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

const rq = (client) => client.snapshotQueues().rq.map(e => e.payload);

afterEach(() => vi.useRealTimers());

describe('sessions.begin({ force })', () => {
  const liveCookie = () => Math.floor(Date.now() / 1000) + 600;

  it('resumes silently on a live session cookie by default', async () => {
    const client = createTestClient({ initialSessionExpiry: liveCookie() }).use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin();
    expect(rq(client).some(p => p.begin_session === 1)).toBe(false);
    expect(client.sessions.isActive()).toBe(true);
  });

  it('force sends begin_session even while the session cookie is live', async () => {
    const client = createTestClient({ initialSessionExpiry: liveCookie() }).use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin({ force: true });
    expect(rq(client).filter(p => p.begin_session === 1)).toHaveLength(1);
  });
});

describe('sessions.begin({ autoExtend })', () => {
  const build = (cfg = {}) => createTestClient({ behaviorSettings: { c: { sui: 1 } }, ...cfg }).use(sessions());

  it('a plain begin() leaves the updates to the app in manual mode (guide § Sessions)', async () => {
    vi.useFakeTimers();
    const client = build();
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(3000);
    expect(rq(client).some(p => p.session_duration !== undefined)).toBe(false);
  });

  it('a plain begin() in hybrid mode lets the SDK send the updates', async () => {
    vi.useFakeTimers();
    const client = build({ manualSessionControlHybridMode: true });
    await client.ready;
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(3000);
    expect(rq(client).some(p => p.session_duration !== undefined)).toBe(true);
  });

  it('autoExtend:false leaves duration reporting to the caller', async () => {
    vi.useFakeTimers();
    const client = build();
    await client.ready;
    client.sessions.begin({ autoExtend: false });
    await vi.advanceTimersByTimeAsync(3000);
    expect(rq(client).some(p => p.session_duration !== undefined)).toBe(false);
    client.sessions.update(7);
    expect(rq(client).filter(p => p.session_duration === 7)).toHaveLength(1);
  });

  it('autoExtend:true lets the SDK send the updates of that session', async () => {
    vi.useFakeTimers();
    const client = build();
    await client.ready;
    client.sessions.begin({ autoExtend: false });
    client.sessions.end(1, { force: true });
    client.sessions.begin({ autoExtend: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(rq(client).some(p => p.session_duration !== undefined && p.session_duration !== 1)).toBe(true);
  });
});
