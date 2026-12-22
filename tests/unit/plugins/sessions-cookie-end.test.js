// end() with the session cookie: an explicit end always sends the real
// end_session and clears the cookie (guide § Sessions, Browser SDKs); only
// leaving the page sends a bare session_duration. A NON-merge device-id
// change ends the session in cookie mode too.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.useRealTimers());

const sessionReqs = (client) => inspectRequests(client.config.transport).sent
  .filter((r) => r.payload.end_session !== undefined || r.payload.session_duration !== undefined);

describe('sessions cookie-aware end()', () => {
  it('end() with a live session cookie sends end_session and clears the cookie', async () => {
    const client = createTestClient().use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin();
    client.sessions.end();
    await client.flush();
    const reqs = sessionReqs(client);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].payload.end_session).toBe(1);
    expect(await client.config.storage.get(`countly:${client.appKey}:cly_session`)).toBeNull();
  });

  it('end({ force: true }) sends the real end_session in cookie mode', async () => {
    const client = createTestClient().use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin();
    client.sessions.end(undefined, { force: true });
    await client.flush();
    const reqs = sessionReqs(client);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].payload.end_session).toBe(1);
  });

  it('an expired cookie (sessionCookieTimeout: 0) means end() is a real end', async () => {
    const client = createTestClient().use(sessions({ sessionCookie: true, sessionCookieTimeout: 0 }));
    await client.ready;
    client.sessions.begin();
    client.sessions.end();
    await client.flush();
    const reqs = sessionReqs(client);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].payload.end_session).toBe(1);
  });

  it('without sessionCookie end() stays a real end (regression)', async () => {
    const client = createTestClient().use(sessions());
    await client.ready;
    client.sessions.begin();
    client.sessions.end();
    await client.flush();
    const reqs = sessionReqs(client);
    expect(reqs).toHaveLength(1);
    expect(reqs[0].payload.end_session).toBe(1);
  });

  it('NON-merge changeDeviceID force-ends the session even in cookie mode', async () => {
    const client = createTestClient({ deviceId: 'old-id' }).use(sessions({ sessionCookie: true }));
    await client.ready;
    client.sessions.begin();
    await client.changeDeviceID('new-id', { merge: false });
    await client.flush();
    const ended = inspectRequests(client.config.transport).sent
      .filter((r) => r.payload.end_session !== undefined);
    expect(ended).toHaveLength(1);
    expect(ended[0].payload.device_id).toBe('old-id');
  });

  it('a device ID change without merge also ends a session that this page has not continued yet', async () => {
    const live = Math.floor(Date.now() / 1000) + 600;
    const client = createTestClient({ deviceId: 'first', initialSessionExpiry: live }).use(sessions({ sessionCookie: true }));
    await client.ready;
    await client.config.storage.set(`countly:${client.appKey}:cly_session`, String(live));
    await client.changeDeviceID('second', { merge: false });
    expect(await client.config.storage.get(`countly:${client.appKey}:cly_session`)).toBeNull();
    client.sessions.begin();
    const begun = client.snapshotQueues().rq.filter((request) => request.payload.begin_session);
    expect(begun.map((request) => request.payload.device_id)).toEqual(['second']);
  });
});
