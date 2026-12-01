import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

const describeQueue = (client) => client.snapshotQueues().rq.map((e) => {
  const p = e.payload;
  const who = p.device_id;
  if (p.begin_session) return `begin_session@${who}`;
  if (p.end_session) return `end_session@${who}`;
  if (p.old_device_id) return `merge(${p.old_device_id})@${who}`;
  if (p.events) return `events[${p.events.map((x) => (x.key === '[CLY]_view' ? (x.dur !== undefined ? 'view-end' : 'view-start') : x.key)).join(',')}]@${who}`;
  if (p.user_details) return `user_details@${who}`;
  return `other@${who}`;
});

const build = () => createTestClient({ testMode: true, deviceId: 'old' })
  .use(events()).use(sessions()).use(views()).use(users());

describe('order of requests around a session end and a device ID change', () => {
  it('ending a session sends the pending events first', async () => {
    const client = build();
    await client.ready;
    client.sessions.begin();
    client.events.track({ key: 'a' });
    client.sessions.end(undefined, { force: true });
    expect(describeQueue(client)).toEqual(['begin_session@old', 'events[a]@old', 'end_session@old']);
  });

  it('a change without merge stops views, sends events and profile changes, then ends the session, all under the old ID', async () => {
    const client = createTestClient({ testMode: true, deviceId: 'old', manualSessionControl: false })
      .use(events()).use(sessions()).use(views()).use(users());
    await client.ready;
    client.views.start('Manual');
    client.events.track({ key: 'a' });
    client.users.setProperty('p', 1);
    client.changeDeviceID('new', { merge: false });
    expect(describeQueue(client)).toEqual([
      'begin_session@old',
      'events[view-start,a]@old',
      'user_details@old',
      'events[view-end]@old',
      'end_session@old',
      'begin_session@new',
    ]);
  });

  it('a change with merge sends pending events and profile changes under the old ID before the merge request', async () => {
    const client = build();
    await client.ready;
    client.events.track({ key: 'e' });
    client.users.setProperty('p', 1);
    client.changeDeviceID('new', { merge: true });
    expect(describeQueue(client)).toEqual(['events[e]@old', 'user_details@old', 'merge(old)@new']);
  });

  it('setID merging an SDK-generated ID keeps the same order', async () => {
    const client = createTestClient({ testMode: true }).use(events()).use(users());
    await client.ready;
    const generated = client.deviceId;
    client.events.track({ key: 'e' });
    client.users.setProperty('p', 1);
    client.setID('known-user');
    expect(describeQueue(client)).toEqual([
      `events[e]@${generated}`, `user_details@${generated}`, `merge(${generated})@known-user`,
    ]);
  });
});
