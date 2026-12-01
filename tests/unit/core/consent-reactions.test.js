import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';

const allEvents = (client) => {
  const { rq, eq } = client.snapshotQueues();
  return [...rq.flatMap((r) => r.payload.events || []), ...eq];
};
const keys = (client) => allEvents(client).map((e) => e.key);
const build = (cfg = {}) => createTestClient({ testMode: true, ...cfg })
  .use(events()).use(views()).use(users()).use(feedback());

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

describe('feature reactions to consent removal (guide § User Consent, Feature reactions)', () => {
  it('events: running timed events are cleared', async () => {
    const client = build({ requireConsent: true, consent: ['events'] });
    await client.ready;
    client.events.startEvent('checkout');
    client.removeConsent('events');
    client.giveConsent('events');
    client.events.endEvent({ key: 'checkout' });
    expect(keys(client)).not.toContain('checkout');
  });

  it('views: the active views are stopped, their end events recorded before the consent goes', async () => {
    const client = build({ requireConsent: true, consent: ['views'] });
    await client.ready;
    client.views.start('Cart');
    client.removeConsent('views');
    client.giveConsent('views');
    client.views.stopAllViews();
    const ends = allEvents(client).filter((e) => e.key === '[CLY]_view' && e.dur !== undefined);
    expect(ends.map((e) => e.segmentation.name)).toEqual(['Cart']);
  });

  it('users: pending profile changes are not sent', async () => {
    const client = build({ requireConsent: true, consent: ['users'] });
    await client.ready;
    client.users.setProperty('plan', 'pro');
    client.removeConsent('users');
    client.giveConsent('users');
    client.users.save();
    expect(client.snapshotQueues().rq.filter((r) => r.payload.user_details)).toEqual([]);
  });

  it('feedback: a widget on screen is closed without a closed event', async () => {
    const client = build({ requireConsent: true, consent: ['feedback'] });
    await client.ready;
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    expect(document.getElementById('countly-surveys-wrapper-W1')).not.toBeNull();
    client.removeConsent('feedback');
    expect(document.getElementById('countly-surveys-wrapper-W1')).toBeNull();
    expect(document.getElementById('csbg')).toBeNull();
    expect(keys(client)).not.toContain('[CLY]_nps');
  });
});

describe('timed events (guide § Events, startEvent)', () => {
  it('are kept on a device ID change with merge and cleared without merge', async () => {
    const client = build();
    await client.ready;
    client.events.startEvent('kept');
    client.changeDeviceID('merged', { merge: true });
    client.events.endEvent({ key: 'kept' });
    client.events.startEvent('dropped');
    client.changeDeviceID('other-user');
    client.events.endEvent({ key: 'dropped' });
    expect(keys(client)).toContain('kept');
    expect(keys(client)).not.toContain('dropped');
  });

  it('are cleared when the SDK is halted', async () => {
    const client = build();
    await client.ready;
    client.events.startEvent('before-halt');
    client.halt();
    client.resume();
    client.events.endEvent({ key: 'before-halt' });
    expect(keys(client)).not.toContain('before-halt');
  });
});
