// What a visitor or the server decides in one tab of a site holds in the open tabs too, as with countly-sdk-web.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'OTHER_TABS_KEY';
let sent;
const start = (extra) => Countly.init({
  app_key: APP, url: 'https://try.count.ly', device_id: 'user', enable_orientation_tracking: false, manual_session_control: true,
  fake_request_handler: (request) => {
    sent.push(request.params);
    return { status: 200, responseText: request.params.method === 'sc' ? '{"v":2,"t":1,"c":{}}' : '{"result":"Success"}' };
  },
  ...extra,
});
/**
 * Another tab stores a value, or removes it with null, which this page hears of through a storage event.
 * @param {string} name
 * @param {any} value
 * @param {(value: any) => string} [encode]
 */
const otherTabStores = (name, value, encode = JSON.stringify) => {
  const key = `${APP}/${name}`;
  const newValue = value === null ? null : encode(value);
  if (newValue === null) localStorage.removeItem(key);
  else localStorage.setItem(key, newValue);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
};
const recorded = () => {
  const { eventQ, requestQ } = Countly._internals.getLocalQueues();
  return requestQ.filter((r) => r.events).flatMap((r) => JSON.parse(r.events)).concat(eventQ).map((e) => e.key);
};

beforeEach(() => { sent = []; localStorage.clear(); sessionStorage.clear(); });
afterEach(() => {
  Object.values(Countly.i ?? {}).forEach((instance) => instance.halt());
  Countly.halt();
  localStorage.clear();
  sessionStorage.clear();
});

describe('an opt-out in another tab', () => {
  it('stops the recording here at once, and an opt-in there starts it again', async () => {
    await start({ test_mode: true, test_mode_eq: true }).ready;
    Countly.add_event({ key: 'before' });
    otherTabStores('cly_ignore', true);
    expect(Countly.ignore_visitor).toBe(true);
    Countly.add_event({ key: 'after_opt_out' });
    Countly.track_pageview('after_opt_out');
    expect(recorded()).toEqual(['before']);
    Countly.user_details({ name: 'after_opt_out' });
    Countly.userData.save();
    expect(Countly._internals.getLocalQueues().requestQ.filter((r) => r.user_details)).toEqual([]);
    expect(localStorage.getItem(`${APP}/cly_ignore`)).toBe('true');
    otherTabStores('cly_ignore', null);
    Countly.add_event({ key: 'after_opt_in' });
    expect(recorded().pop()).toBe('after_opt_in');
  });

  it('is followed with a custom codec, and an opt-in of countly-sdk-web, which stores false', async () => {
    const encode = (value) => `x${JSON.stringify(value)}`;
    await start({ test_mode: true, test_mode_eq: true, serialize: encode, deserialize: (text) => JSON.parse(text.slice(1)) }).ready;
    otherTabStores('cly_ignore', true, encode);
    expect(Countly.ignore_visitor).toBe(true);
    otherTabStores('cly_ignore', false, encode);
    expect(Countly.ignore_visitor).toBe(false);
  });
});

describe('a page that was opened while the visitor was opted out', () => {
  it.each([
    ['in this tab', () => Countly.opt_in()],
    ['in another tab', () => otherTabStores('cly_ignore', false)],
  ])('begins its session when the visitor opts in %s, and has no view that never started', async (_, optIn) => {
    vi.useFakeTimers();
    try {
      localStorage.setItem(`${APP}/cly_ignore`, 'true');
      await start({ manual_session_control: false }).ready;
      Countly.track_sessions();
      Countly.track_pageview('/opted_out');
      await vi.advanceTimersByTimeAsync(100000);
      expect(sent).toEqual([]);
      optIn();
      Countly.track_pageview('/opted_in');
      await vi.advanceTimersByTimeAsync(130000);
      const session = sent.filter((params) => params.begin_session || params.session_duration !== undefined);
      expect(session.map((params) => (params.begin_session ? 'begin' : 'update'))).toEqual(['begin', 'update', 'update']);
      expect(session.slice(1).every((params) => Number(params.session_duration) < 70)).toBe(true);
      expect(sent.filter((params) => params.hc)).toHaveLength(1);
      window.dispatchEvent(new Event('pagehide'));
      const views = [...sent, ...JSON.parse(localStorage.getItem(`${APP}/cly_queue`) || '[]')].filter((params) => params.events)
        .flatMap((params) => JSON.parse(params.events)).filter((event) => event.key === '[CLY]_view');
      expect(views.map((event) => event.segmentation.name)).not.toContain('/opted_out');
      expect(views[0].segmentation).toMatchObject({ name: '/opted_in', visit: 1 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('behavior settings that another tab fetched', () => {
  it.each([false, true])('apply here at once, with the content triggers (updates disabled: %s)', async (disabled) => {
    await start({ test_mode: true, test_mode_eq: true, disable_sdk_behavior_settings_updates: disabled }).ready;
    Countly.add_event({ key: 'before' });
    otherTabStores('cly_config', { v: 2, t: 2, c: { cet: false }, jt: { e: ['cart'], v: [], p: [] } });
    Countly.add_event({ key: 'after' });
    expect(recorded()).toEqual(['before']);
    expect(Countly.i[APP]._internals.behaviorSettings.contentTriggers()).toEqual({ e: ['cart'], v: [], p: [] });
    otherTabStores('cly_config', { v: 2, t: 3, c: {} });
    Countly.add_event({ key: 'again' });
    expect(recorded()).toEqual(['before', 'again']);
  });

  it('are ignored when the entry is broken or removed, and while this page reports to another app', async () => {
    await start({ test_mode: true, test_mode_eq: true, behavior_settings: { c: { lkl: 5 } }, disable_sdk_behavior_settings_updates: false }).ready;
    otherTabStores('cly_config', { v: 2, t: 2, c: { lkl: 6 } });
    for (const broken of [null, 'text', { c: 1 }, { v: 2 }]) otherTabStores('cly_config', broken);
    Countly.add_event({ key: 'a_long_key' });
    expect(recorded()).toEqual(['a_long']);
    Countly.change_app_key('ANOTHER_APP');
    otherTabStores('cly_config', { v: 2, t: 4, c: { lkl: 3 } });
    Countly.add_event({ key: 'a_long_key' });
    expect(recorded().pop()).toBe('a_long');
  });
});

describe('remote config values that another tab downloaded', () => {
  it('are the values here too, and go away when that tab deletes them', async () => {
    await start().ready;
    expect(Countly.get_remote_config()).toEqual({});
    otherTabStores('cly_remote_configs', { color: 'red', size: 3 });
    expect(Countly.get_remote_config()).toEqual({ color: 'red', size: 3 });
    otherTabStores('cly_remote_configs', { color: 'blue' });
    expect(Countly.get_remote_config()).toEqual({ color: 'blue' });
    otherTabStores('cly_remote_configs', null);
    expect(Countly.get_remote_config()).toEqual({});
  });

  it('are not those of the app that this page reports to since then', async () => {
    await start().ready;
    Countly.change_app_key('ANOTHER_APP');
    otherTabStores('cly_remote_configs', { color: 'red' });
    expect(Countly.get_remote_config()).toEqual({});
  });
});
