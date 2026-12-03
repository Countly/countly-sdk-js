/**
 * Legacy remote_config refetch sequencing on a MERGE change_id.
 *
 * Vitest mirror of the cypress device_id_change RC-sequencing test. Boots the
 * REAL legacy entry (src/legacy/index.js) so the real RC autoFetchGate (reading
 * the live `client.remote_config` property the shim seeds), useExplicitRcApi
 * wiring, and the change_id 1 s merge-delay all fire end to end. The fake
 * request handler observes every send, so we can assert the delayed
 * fetch_remote_config_explicit carries the NEW device id.
 *
 * Fake timers are installed AFTER init (matching the RC plugin suite) so the
 * client's async rehydrate / ready settle on real timers first.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

describe('legacy remote_config refetch sequencing', () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => '{"result":"Success"}',
    });
    localStorage.clear();
  });

  afterEach(async () => {
    if (vi.isFakeTimers()) vi.useRealTimers();
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('merge change_id downloads remote config for the NEW device id once the merge request was sent (gated on live inst.remote_config)', async () => {
    const seen = [];
    const handler = (req) => {
      seen.push(req);
      const isRc = req && req.params && req.params.method === 'rc';
      return { status: 200, responseText: isRc ? '{}' : '{"result":"Success"}' };
    };

    const inst = Countly.init({
      app_key: 'RC_SEQ_KEY',
      url: 'https://try.count.ly',
      disable_sdk_behavior_settings_updates: true,
      use_explicit_rc_api: true,
      device_id: 'dev-supplied',                 // a concrete dev id so the change is a merge
      fake_request_handler: handler,
    });
    await inst.ready;
    inst.giveConsent('remote-config');           // RC fetch is consent-gated

    // Enable the legacy auto-fetch gate by setting the remote_config callback
    // AFTER init (exactly what the cypress spec does). The RC plugin's
    // autoFetchGate reads this LIVE at fire time.
    inst.remote_config = function rc() {};

    // Now arm fake timers and trigger a MERGE change. The RC refetch is delayed
    // ~1 s (legacy change_id setTimeout :1613-1616) so old_device_id drains first.
    vi.useFakeTimers();
    const isRcFetch = (r) =>
      r && r.functionName === 'fetch_remote_config_explicit'
        && r.params && r.params.device_id === 'new ID' && r.params.method === 'rc';

    Countly.change_id('new ID', true);           // merge

    expect(seen.some(isRcFetch)).toBe(false);

    // the merge waits for what the other tabs leave (countly-sdk-js collect window, 500 ms), then goes out first
    await vi.advanceTimersByTimeAsync(600);
    await inst.flush();
    await vi.advanceTimersByTimeAsync(10);

    const rcIndex = seen.findIndex(isRcFetch);
    const mergeIndex = seen.findIndex((r) => r && r.params && r.params.old_device_id !== undefined);
    expect(mergeIndex).toBeGreaterThanOrEqual(0);
    expect(rcIndex).toBeGreaterThan(mergeIndex);
    const rcReq = seen[rcIndex];
    expect(rcReq.params.device_id).toBe('new ID');
    expect(rcReq.params.method).toBe('rc');
  });
});
