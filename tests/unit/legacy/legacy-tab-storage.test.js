import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const KEY = 'TAB_KEY/cly_queue';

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
    localStorage.setItem(KEY, JSON.stringify([
      { app_key: 'TAB_KEY', device_id: 'other-tab', timestamp: 1716800000000, probe: 'handed' },
    ]));
    const inst = Countly.init({ app_key: 'TAB_KEY', url: 'https://test.count.ly', test_mode: true, disable_sdk_behavior_settings_updates: true });
    await inst.ready;
    await vi.advanceTimersByTimeAsync(200);
    expect(inst.snapshotQueues().rq.map((r) => r.payload.probe)).toContain('handed');
    expect(localStorage.getItem(KEY) || '').not.toContain('handed');
  });

  describe('the queue operations reach the requests that wait in the shared list after a failed sending', () => {
    const waiting = () => JSON.parse(localStorage.getItem(KEY) || '[]').map((r) => `${r.app_key}:${JSON.parse(r.events)[0].key}`);
    beforeEach(async () => {
      const inst = Countly.init({
        app_key: 'TAB_KEY', url: 'https://test.count.ly', manual_session_control: true, disable_sdk_behavior_settings_updates: true, enable_orientation_tracking: false,
        fake_request_handler: () => ({ status: 503, responseText: 'down' }),
      });
      await inst.ready;
      Countly.add_event({ key: 'for_a' });
      await vi.advanceTimersByTimeAsync(3000);
      expect(waiting()).toEqual(['TAB_KEY:for_a']);
      Countly.change_app_key('KEY_B');
    });

    it('remove_different_app_keys_from_queue drops them', () => {
      Countly.remove_different_app_keys_from_queue();
      expect(waiting()).toEqual([]);
    });

    it('replace_all_app_keys_in_queue_with_current_app_key gives them the new app key', () => {
      Countly.replace_all_app_keys_in_queue_with_current_app_key();
      expect(waiting()).toEqual(['KEY_B:for_a']);
    });

    it('halt leaves them to the other tabs and the next page', () => {
      Countly.halt();
      expect(waiting()).toEqual(['TAB_KEY:for_a']);
    });

    it('flush_queues discards them', () => {
      Countly.flush_queues();
      expect(waiting()).toEqual([]);
    });

    it('remove_different_app_keys_from_queue keeps those of the current app', () => {
      Countly.change_app_key('TAB_KEY');
      Countly.remove_different_app_keys_from_queue();
      expect(waiting()).toEqual(['TAB_KEY:for_a']);
    });
  });
});
