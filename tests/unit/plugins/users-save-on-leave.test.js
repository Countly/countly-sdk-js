import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); localStorage.clear(); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

const customOf = (envelopes) => envelopes
  .map((e) => e.payload)
  .filter((p) => p.user_details)
  .map((p) => (typeof p.user_details === 'string' ? JSON.parse(p.user_details) : p.user_details).custom);
const savedCustom = (client) => customOf(client.snapshotQueues().rq);
// the browser entry hands the requests of a page that is left to the site's other tabs, in the shared queue
const leftCustom = (appKey) => customOf(JSON.parse(localStorage.getItem(`countly:${appKey}:queue`) || '[]'));

describe('pending user profile changes when the page is left (guide § User Profiles)', () => {
  it('the browser entry saves them when the page is left, also while no session is tracked', async () => {
    const client = createBrowserClient({
      appKey: 'LEAVE_KEY', url: 'https://test.count.ly', transport: fakeTransport({ alwaysOk: true }),
      disableSBSUpdates: true, disableHeartbeat: true, testMode: true, manualSessionControl: true,
    }).use(events()).use(users({ batch: true }));
    await client.ready;
    client.users.setProperty('plan', 'pro');
    expect(savedCustom(client)).toEqual([]);
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(10);
    expect(savedCustom(client).concat(leftCustom('LEAVE_KEY'))).toEqual([{ plan: 'pro' }]);
    await client.destroy();
  });

  it('the legacy entry saves them when the page is left, without track_sessions', async () => {
    const buildClient = (cfg) => createTestClient(cfg).use(events()).use(users({ batch: true }));
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await client.ready;
    Countly.userData.set('plan', 'pro');
    expect(savedCustom(client)).toEqual([]);
    window.dispatchEvent(new Event('pagehide'));
    expect(savedCustom(client)).toEqual([{ plan: 'pro' }]);
  });
});
