import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { users } from '../../../src/plugins/users/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(sessions()).use(events()).use(users());

const start = (extra) => {
  const Countly = wireLegacyShim({ buildClient });
  Countly.noHeartBeat = true;
  Countly.init({ app_key: 'KEY_A', url: 'https://a.example', test_mode: true, ...extra });
  return Countly;
};
const appKeys = (Countly) => Countly._internals.getRequestQueue().map((r) => r.app_key);

describe('change_server_url, change_app_key and the queue operations (legacy API)', () => {
  it('change_server_url sends the later requests to the new URL and ignores an invalid one', () => {
    const Countly = start();
    Countly.change_server_url('https://b.example//');
    expect(Countly.i.KEY_A.config.url).toBe('https://b.example');
    Countly.change_server_url('not a url');
    expect(Countly.i.KEY_A.config.url).toBe('https://b.example');
  });

  it('change_server_url ends the wait after a failed request, which was for the previous server', async () => {
    const transport = fakeTransport({ alwaysOk: false });
    const Countly = start({ test_mode: false, transport });
    const instance = Countly.i.KEY_A;
    await instance.ready;
    Countly.add_event({ key: 'e1' });
    await instance.flush();
    expect(transport.sent.length).toBe(1);
    await instance.flush();
    expect(transport.sent.length).toBe(1);
    Countly.change_server_url('https://b.example');
    await instance.flush();
    expect(transport.sent.at(-1).url.startsWith('https://b.example/')).toBe(true);
  });

  it('change_app_key runs the calls waiting in Countly.q first and keeps the instance on its init key', () => {
    const Countly = start();
    Countly.q.push(['add_event', { key: 'queued_before_change' }]);
    Countly.change_app_key('KEY_B');
    expect(Countly.i.KEY_A).toBeDefined();
    expect(Countly.i.KEY_B).toBeUndefined();
    expect(Countly.i.KEY_A.appKey).toBe('KEY_B');
    const first = Countly._internals.getRequestQueue()[0];
    expect(first.app_key).toBe('KEY_A');
    expect(JSON.parse(first.events).map((e) => e.key)).toEqual(['queued_before_change']);
    Countly.add_event({ key: 'after_change' });
    Countly._internals.sendEventsForced();
    expect(appKeys(Countly)).toEqual(['KEY_A', 'KEY_B']);
  });

  it('replace_all_app_keys_in_queue_with_current_app_key and remove_different_app_keys_from_queue work on the queued requests', () => {
    const Countly = start();
    Countly.add_event({ key: 'for_a' });
    Countly.change_app_key('KEY_B');
    Countly.add_event({ key: 'for_b' });
    Countly._internals.sendEventsForced();
    expect(appKeys(Countly)).toEqual(['KEY_A', 'KEY_B']);
    Countly.remove_different_app_keys_from_queue();
    expect(appKeys(Countly)).toEqual(['KEY_B']);
    Countly.change_app_key('KEY_C');
    Countly.replace_all_app_keys_in_queue_with_current_app_key();
    expect(appKeys(Countly)).toEqual(['KEY_C']);
  });

  it('flush_queues discards the queued events and requests and keeps timed events and pending user profile changes', () => {
    const Countly = start();
    Countly.add_event({ key: 'sent_part' });
    Countly._internals.sendEventsForced();
    Countly.add_event({ key: 'waiting' });
    Countly.start_event('timed');
    Countly.userData.set('plan', 'pro');
    Countly.flush_queues();
    expect(Countly._internals.getRequestQueue()).toEqual([]);
    expect(Countly._internals.getEventQueue()).toEqual([]);
    vi.advanceTimersByTime(2000);
    Countly.end_event('timed');
    expect(Countly._internals.getEventQueue().map((e) => e.key)).toEqual(['timed']);
    Countly.userData.save();
    expect(Countly._internals.getRequestQueue().some((r) => r.user_details !== undefined)).toBe(true);
  });

  it('runs the calls given to Countly.q before init in their order', () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    Countly.q.push(['add_event', { key: 'for_a' }]);
    Countly.q.push(['change_app_key', 'KEY_B']);
    Countly.q.push(['add_event', { key: 'for_b' }]);
    Countly.change_server_url('https://b.example');
    Countly.init({ app_key: 'KEY_A', url: 'https://a.example', test_mode: true });
    Countly._internals.sendEventsForced();
    expect(appKeys(Countly)).toEqual(['KEY_A', 'KEY_B']);
    expect(Countly.i.KEY_A.config.url).toBe('https://b.example');
  });
});
