import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'OPTOUT_KEY';

const stubFetch = () => vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });

describe('legacy entry — opt-out and content consent', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetch();
    localStorage.clear();
  });

  afterEach(async () => {
    if (vi.isFakeTimers()) vi.useRealTimers();
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  const init = (extra = {}) => Countly.init({
    app_key: APP, url: 'https://try.count.ly', test_mode: true, test_mode_eq: true,
    disable_sdk_behavior_settings_updates: true, ...extra,
  });

  it('opt_out persists across halt + re-init on the same storage and keeps blocking events', async () => {
    const first = init();
    await first.ready;
    Countly.opt_out();
    await Promise.resolve();
    expect(localStorage.getItem(`countly:${APP}:optout`)).toBe('true');
    Countly.halt();
    const second = init();
    expect(Countly.ignore_visitor).toBe(true);
    Countly.add_event({ key: 'buy' });
    expect(Countly._internals.getLocalQueues().eventQ).toHaveLength(0);
    Countly.opt_in();
    expect(Countly.ignore_visitor).toBe(false);
    Countly.add_event({ key: 'buy' });
    expect(Countly._internals.getLocalQueues().eventQ).toHaveLength(1);
    await second.ready;
  });

  it('a legacy cly_ignore opt-out is adopted on upgrade', async () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    const inst = init();
    expect(Countly.ignore_visitor).toBe(true);
    await inst.ready;
  });

  it('enterContentZone without the content consent is ignored under require_consent (guide § Conventions, Consent)', async () => {
    const inst = init({ require_consent: true });
    await inst.ready;
    vi.useFakeTimers();
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(4001);
    const names = () => Countly._internals.testingGetRequests().map(r => r.functionName);
    expect(names()).not.toContain('sendContentRequest,');
    Countly.add_consent('content');
    await vi.advanceTimersByTimeAsync(10);
    expect(names()).not.toContain('sendContentRequest,');
    Countly.content.enterContentZone();
    await vi.advanceTimersByTimeAsync(10);
    expect(names()).toContain('sendContentRequest,');
    Countly.content.exitContentZone();
  });
});
