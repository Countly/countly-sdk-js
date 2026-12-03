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

  /**
   * Start the legacy SDK with consent required and count its content requests.
   * @returns {Promise<{ count: () => number }>}
   */
  const start = async () => {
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
    return { count: () => contentRequests };
  };

  it('remembers enterContentZone without the content consent and enters the zone once it is given', async () => {
    const run = await start();
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run.count()).toBe(0);
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(100);
    expect(run.count()).toBe(1);
  });

  it('enters the zone again when the content consent is given again after it was removed', async () => {
    const run = await start();
    Countly.add_consent('content');
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run.count()).toBe(1);
    Countly.remove_consent('content');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run.count()).toBe(1);
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(100);
    expect(run.count()).toBe(2);
  });

  it('does not enter the zone for the next user after a device ID change without merge', async () => {
    const run = await start();
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(5_000);
    Countly.change_id('next user', false);
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run.count()).toBe(0);
  });

  it('does not enter the zone after exitContentZone, also when the consent is given later', async () => {
    const run = await start();
    Countly.content.enterContentZone();
    Countly.content.exitContentZone();
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run.count()).toBe(0);
  });
});
