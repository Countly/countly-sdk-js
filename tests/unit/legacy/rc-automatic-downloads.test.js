import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('automatic downloads of the legacy remote_config option', () => {
  let originalFetch;
  let seen;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    seen = [];
  });

  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  const init = (extra) => Countly.init({
    app_key: 'RC_AUTO_KEY',
    url: 'https://try.count.ly',
    disable_sdk_behavior_settings_updates: true,
    remote_config: true,
    fake_request_handler: (req) => {
      seen.push(req);
      const isRc = req && req.params && req.params.method === 'rc';
      return { status: 200, responseText: isRc ? '{"color":"red"}' : '{"result":"Success"}' };
    },
    ...extra,
  });
  const rcRequests = () => seen.filter((req) => req && req.params && req.params.method === 'rc');

  it('downloads remote config once the remote-config consent is given after init', async () => {
    const inst = init({ require_consent: true });
    await inst.ready;
    await pause(100);
    expect(rcRequests()).toHaveLength(0);
    Countly.add_consent('remote-config');
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(1));
    await vi.waitFor(() => expect(Countly.get_remote_config()).toEqual({ color: 'red' }));
  });

  it('downloads remote config once offline mode ends, for the new device ID', async () => {
    const inst = init({ offline_mode: true });
    await inst.ready;
    await pause(100);
    expect(rcRequests()).toHaveLength(0);
    Countly.disable_offline_mode('real-user');
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(1));
    expect(rcRequests()[0].params.device_id).toBe('real-user');
  });

  it('downloads remote config again after the server URL changes', async () => {
    const inst = init();
    await inst.ready;
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(1));
    Countly.change_server_url('https://other.count.ly');
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(2));
    expect(String(rcRequests()[1].url)).toContain('https://other.count.ly');
  });

  it('downloads remote config again after an enrollment into an A/B test variant', async () => {
    const inst = init();
    await inst.ready;
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(1));
    await inst.abTesting.enrollIntoVariant('color', 'blue');
    await vi.waitFor(() => expect(rcRequests()).toHaveLength(2));
  });
});
