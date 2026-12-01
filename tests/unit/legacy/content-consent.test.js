import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

describe('legacy content zone consent (guide § Content Zone, Consent)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
    localStorage.clear();
  });
  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    vi.useRealTimers();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('ignores enterContentZone without the content consent; the app enters again once it is given', async () => {
    let contentRequests = 0;
    const inst = Countly.init({
      app_key: 'CONTENT_CONSENT_KEY',
      url: 'https://try.count.ly',
      require_consent: true,
      disable_sdk_behavior_settings_updates: true,
      fake_request_handler: (req) => {
        if (req.params && req.params.method === 'queue') contentRequests++;
        return { status: 200, responseText: '{"result":"Success"}' };
      },
    });
    await inst.ready;
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(contentRequests).toBe(0);
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(100);
    expect(contentRequests).toBe(0);
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(100);
    expect(contentRequests).toBe(1);
  });
});
