import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'OPTIONS_KEY';
const NOW = 1716800000000;

describe('legacy session and domain options', () => {
  let originalFetch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, ...extra,
  });
  const requests = () => Countly._internals.getLocalQueues().requestQ;

  it('session_cookie_timeout sets how long the session continues after the last session request', async () => {
    const instance = init({ session_cookie_timeout: 1 });
    await instance.ready;
    Countly.track_sessions();
    await vi.advanceTimersByTimeAsync(10);
    expect(Number(localStorage.getItem(`${APP}/cly_session`))).toBe(Math.floor(NOW / 1000) + 60);
  });

  it('inactivity_time sets after how many minutes without input the session time pauses', async () => {
    const paused = init({ inactivity_time: 1 });
    await paused.ready;
    Countly.track_sessions();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(requests().filter((r) => r.session_duration !== undefined && r.end_session === undefined)).toHaveLength(0);
    Countly.halt();
    localStorage.clear();

    const counted = init({});
    await counted.ready;
    Countly.track_sessions();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(requests().filter((r) => r.session_duration !== undefined && r.end_session === undefined).length).toBeGreaterThanOrEqual(2);
  });

  it('track_domains false leaves the domain out of view events', async () => {
    const instance = init({ track_domains: false });
    await instance.ready;
    Countly.track_pageview('/pricing');
    const [view] = Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === '[CLY]_view');
    expect(view.segmentation).not.toHaveProperty('domain');
    Countly.halt();
    localStorage.clear();
    sessionStorage.clear();

    const tracked = init({});
    await tracked.ready;
    Countly.track_pageview('/pricing');
    const [withDomain] = Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === '[CLY]_view');
    expect(withDomain.segmentation.domain).toBe(location.hostname);
  });

  it('a session_cookie_timeout or inactivity_time that is not a number of at least 0 is ignored with a warning', async () => {
    const logs = [];
    const instance = init({ session_cookie_timeout: -1, inactivity_time: 'soon', logger: (msg, level) => logs.push([level, msg]) });
    await instance.ready;
    Countly.track_sessions();
    await vi.advanceTimersByTimeAsync(10);
    expect(Number(localStorage.getItem(`${APP}/cly_session`))).toBe(Math.floor(NOW / 1000) + 30 * 60);
    expect(logs.filter(([level, msg]) => level === 'warn' && /sessionCookieTimeout|inactivity/.test(msg))).toHaveLength(2);
  });

  it('disable_location starts with location off: begin_session carries the empty location and no location values', async () => {
    const instance = init({ disable_location: true, country_code: 'DE', city: 'Berlin' });
    await instance.ready;
    Countly.begin_session();
    await vi.advanceTimersByTimeAsync(10);
    const begin = requests().find((r) => r.begin_session !== undefined);
    expect(begin.location).toBe('');
    expect(begin).not.toHaveProperty('country_code');
    expect(begin).not.toHaveProperty('city');
  });

  it('without disable_location the location values go with begin_session', async () => {
    const instance = init({ country_code: 'DE', city: 'Berlin' });
    await instance.ready;
    Countly.begin_session();
    await vi.advanceTimersByTimeAsync(10);
    const begin = requests().find((r) => r.begin_session !== undefined);
    expect(begin.country_code).toBe('DE');
    expect(begin.city).toBe('Berlin');
  });
});
