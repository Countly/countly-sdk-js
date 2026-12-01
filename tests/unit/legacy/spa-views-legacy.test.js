import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'SPA_KEY';

describe('legacy entry: no automatic view tracking (countly-sdk-web parity, guide § View Tracking)', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('a route change records no view; track_pageview records the views and their durations', async () => {
    const instance = Countly.init({ app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true, disable_sdk_behavior_settings_updates: true });
    await instance.ready;
    history.pushState({}, '', '/pricing');
    const routeViews = () => Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === '[CLY]_view');
    expect(routeViews()).toEqual([]);
    Countly.track_pageview('/home');
    Countly.track_pageview('/pricing');
    expect(routeViews().map((e) => [e.segmentation.name, e.dur !== undefined])).toEqual([
      ['/home', false], ['/home', true], ['/pricing', false],
    ]);
  });
});

describe('legacy entry: enable_automatic_view_tracking', () => {
  let originalFetch;
  const routeViews = () => Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === '[CLY]_view');
  const starts = () => routeViews().filter((e) => e.segmentation.visit === 1).map((e) => e.segmentation.name);
  const CONFIG = { app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true, disable_sdk_behavior_settings_updates: true };
  const originalUrl = window.location.href;
  // happy-dom keeps the address when history.pushState gets a relative URL, so the address is set first
  const moveTo = async (address) => {
    window.happyDOM.setURL(`http://localhost${address}`);
    history.pushState({}, '', address);
    await new Promise((resolve) => setTimeout(resolve, 5));
  };

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    window.happyDOM.setURL('http://localhost/start');
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
    window.happyDOM.setURL(originalUrl);
  });

  it('records a view for the page at init and one for each page change, and ignores track_pageview with a warning', async () => {
    const lines = [];
    const instance = Countly.init({ ...CONFIG, enable_automatic_view_tracking: true, log_listener: (message, level) => lines.push([level, message]) });
    await instance.ready;
    expect(starts()).toEqual(['/start']);
    await moveTo('/pricing');
    expect(starts()).toEqual(['/start', '/pricing']);
    Countly.track_pageview('/by-the-app');
    Countly.track_view('/by-the-app');
    expect(starts()).toEqual(['/start', '/pricing']);
    expect(lines.filter(([level, message]) => level === 'warning' && /automatic view tracking is on/.test(message)).length).toBeGreaterThanOrEqual(2);
  });

  it('follows automatic_view_tracking_mode and automatic_view_tracking_exclusions', async () => {
    const instance = Countly.init({
      ...CONFIG, enable_automatic_view_tracking: true, automatic_view_tracking_mode: 'hash', automatic_view_tracking_exclusions: ['^/admin'],
    });
    await instance.ready;
    await moveTo('/start#/inbox');
    await moveTo('/start#/admin/users');
    expect(starts()).toEqual(['/', '/inbox']);
    expect(routeViews().filter((e) => e.dur !== undefined).map((e) => e.segmentation.name)).toEqual(['/', '/inbox']);
  });

  it('the getViewName and getViewUrl the app gives win over the mode', async () => {
    const instance = Countly.init({
      ...CONFIG, enable_automatic_view_tracking: true, getViewName: () => `Named ${location.pathname}`, getViewUrl: () => `addr:${location.pathname}`,
    });
    await instance.ready;
    expect(routeViews().map((e) => [e.segmentation.name, e.segmentation.view])).toEqual([['Named /start', 'addr:/start']]);
  });
});
