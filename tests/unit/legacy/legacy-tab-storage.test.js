import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const KEY = 'countly:TAB_KEY:queue';

describe('legacy entry request storage across tabs (guide § Request Queue Storage Format, browser SDKs)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('keeps the tab\'s requests in sessionStorage and hands them over to localStorage when the page is left', async () => {
    const inst = Countly.init({ app_key: 'TAB_KEY', url: 'https://test.count.ly', test_mode: true, disable_sdk_behavior_settings_updates: true });
    await inst.ready;
    inst.addDirectRequest({ probe: 'tab' });
    await vi.advanceTimersByTimeAsync(200);
    expect(sessionStorage.getItem(KEY) || '').toContain('probe');
    expect(localStorage.getItem(KEY) || '').not.toContain('probe');
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(10);
    expect(localStorage.getItem(KEY) || '').toContain('probe');
  });

  it('a page load adopts the requests other tabs handed over', async () => {
    localStorage.setItem(KEY, JSON.stringify([{
      id: 'handed-over', url: '/i', method: 'POST', enqueuedAt: 1716800000000, validator: 'strict',
      payload: { app_key: 'TAB_KEY', device_id: 'other-tab', timestamp: 1716800000000, probe: 'handed' },
    }]));
    const inst = Countly.init({ app_key: 'TAB_KEY', url: 'https://test.count.ly', test_mode: true, disable_sdk_behavior_settings_updates: true });
    await inst.ready;
    await vi.advanceTimersByTimeAsync(200);
    expect(inst.snapshotQueues().rq.map((r) => r.payload.probe)).toContain('handed');
    expect(localStorage.getItem(KEY) || '').not.toContain('handed');
  });
});
