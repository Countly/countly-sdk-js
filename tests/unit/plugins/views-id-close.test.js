// Android-parity deliberate view closing:
// every open view is individually closeable by the id its opener returned
// (stopViewWithID), all open views can be stopped at once (stopAllViews), and
// a NON-merge device-id change closes every open view under the OLD identity
// (the "user changed" scenario). Session end intentionally does NOT close
// timed views — only the auto-stopped slot (existing legacy-web behavior).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

beforeEach(() => vi.useRealTimers());
afterEach(() => vi.useRealTimers());

const evsOf = (p) => (typeof p === 'string' ? JSON.parse(p) : p);
const closesOf = (client) => inspectRequests(client.config.transport).sent
  .filter((r) => r.payload.events)
  .flatMap((r) => evsOf(r.payload.events))
  .filter((e) => e.key === '[CLY]_view' && e.dur !== undefined);

describe('views deliberate closing (Android parity)', () => {
  it('stopViewWithID closes exactly the view whose id start() returned', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;
    const idA = client.views.start('a');
    client.views.start('b');
    client.views.stopViewWithID(idA);
    await client.flush();
    const closes = closesOf(client);
    expect(closes).toHaveLength(1);
    expect(closes[0].segmentation.name).toBe('a');
    expect(closes[0].id).toBe(idA);
  });

  it('stopViewWithID merges the supplied segmentation into the close event', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;
    const id = client.views.start('a');
    client.views.stopViewWithID(id, { why: 'test' });
    await client.flush();
    const closes = closesOf(client);
    expect(closes[0].segmentation).toMatchObject({ name: 'a', why: 'test' });
  });

  it('stopAllViews closes every open view with the shared segmentation', async () => {
    const client = createTestClient().use(events()).use(views());
    await client.ready;
    client.views.start('a');
    client.views.start('b');
    client.views.stopAllViews({ why: 'shutdown' });
    await client.flush();
    const closes = closesOf(client);
    expect(closes).toHaveLength(2);
    expect(closes.map((e) => e.segmentation.name).sort()).toEqual(['a', 'b']);
    for (const c of closes) expect(c.segmentation.why).toBe('shutdown');
  });

  it('NON-merge changeDeviceID closes all open views under the OLD device id', async () => {
    const client = createTestClient({ deviceId: 'old-id' }).use(events()).use(views());
    await client.ready;
    client.views.start('a');
    await client.changeDeviceID('new-id', { merge: false });
    await client.flush();
    const reqs = inspectRequests(client.config.transport).sent.filter((r) => r.payload.events);
    const closeReq = reqs.find((r) => evsOf(r.payload.events).some((e) => e.key === '[CLY]_view' && e.dur !== undefined));
    expect(closeReq).toBeDefined();
    expect(closeReq.payload.device_id).toBe('old-id');
  });

  it('merge changeDeviceID does NOT close open views', async () => {
    const client = createTestClient({ deviceId: 'old-id' }).use(events()).use(views());
    await client.ready;
    client.views.start('a');
    await client.changeDeviceID('merged-id', { merge: true });
    await client.flush();
    expect(closesOf(client)).toHaveLength(0);
  });

  it('session end still leaves timed views open (only the auto-stopped slot closes)', async () => {
    const client = createTestClient().use(sessions()).use(events()).use(views());
    await client.ready;
    client.sessions.begin();
    client.views.start('timed');
    client.sessions.end();
    await client.flush();
    expect(closesOf(client)).toHaveLength(0);
  });
});
