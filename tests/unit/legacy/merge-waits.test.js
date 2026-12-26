// After a device ID change with merge, no request for the new ID may reach the server before the merge request (guide
// § Device ID Management). What waits for it has to go out also when that request is removed or another tab sends it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';
import { createClient, remoteConfig } from '../../../src/entries/browser.js';

const APP = 'MERGE_KEY';
let down;
let calls;
let settings;
/**
 * The test server: it refuses the requests of the queue while it is down.
 * @param {Record<string, any>} params
 * @returns {{ status: number, text: string }} its answer
 */
const answer = (params) => {
  const kind = params.method === 'sc' ? 'settings' : (params.method === 'rc' ? 'values' : (params.old_device_id ? 'merge' : 'queue'));
  calls.push(`${kind} ${params.app_key} ${params.device_id}`);
  if (down && (kind === 'merge' || kind === 'queue')) return { status: 503, text: 'down' };
  return { status: 200, text: { settings, values: `{"user":"${params.device_id}"}` }[kind] || '{"result":"Success"}' };
};
const start = (extra) => Countly.init({
  app_key: APP, url: 'https://sdk.test.invalid', device_id: 'first', manual_session_control: true, enable_orientation_tracking: false, disable_health_check: true,
  fake_request_handler: ({ params }) => { const { status, text } = answer(params); return { status, responseText: text }; }, ...extra,
});
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);
const fetched = () => calls.filter((call) => /^(settings|values)/.test(call));
const mergeIsLeft = () => expect(localStorage.getItem(`${APP}/cly_queue`)).toContain('old_device_id');

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); down = false; calls = []; settings = '{"v":2,"t":1,"c":{}}'; });
afterEach(() => { Countly.halt(); vi.useRealTimers(); localStorage.clear(); sessionStorage.clear(); });

describe('a request that waits for a merge request which the site removes from the queue', () => {
  it.each([
    ['flush_queues', APP, () => Countly.flush_queues()],
    ['remove_different_app_keys_from_queue', 'OTHER_KEY', () => Countly.remove_different_app_keys_from_queue()],
  ])('goes out after %s', async (_, app, remove) => {
    await start({ disable_sdk_behavior_settings_updates: true }).ready;
    down = true;
    Countly.change_id('second', true);
    await pass(3000);
    mergeIsLeft();
    if (app !== APP) Countly.change_app_key(app);
    const got = vi.fn();
    Countly.fetch_remote_config(got);
    await pass(1000);
    expect(fetched()).toEqual([]);
    remove();
    await pass(1000);
    expect(fetched()).toEqual([`values ${app} second`]);
    expect(got).toHaveBeenCalledTimes(1);
    expect(got.mock.calls[0][1]).toEqual({ user: 'second' });
  });

  it('goes out when another tab took the merge request, without another request of this tab', async () => {
    await start({ disable_sdk_behavior_settings_updates: true }).ready;
    down = true;
    Countly.change_id('second', true);
    await pass(3000);
    mergeIsLeft();
    const got = vi.fn();
    Countly.fetch_remote_config(got);
    await pass(1000);
    expect(got).not.toHaveBeenCalled();
    localStorage.removeItem(`${APP}/cly_queue`);
    down = false;
    await pass(120000);
    expect(got).toHaveBeenCalledTimes(1);
  });

  it('goes out after flushQueues of the npm client', async () => {
    const client = createClient({
      appKey: APP, url: 'https://sdk.test.invalid', deviceId: 'first', disableSBSUpdates: true, disableHealthCheck: true,
      transport: { send: async ({ payload }) => { const { status, text } = answer(payload); return { ok: status === 200, status, body: text, durationMs: 0 }; } },
    }).use(remoteConfig());
    await client.ready;
    down = true;
    client.changeDeviceID('second', { merge: true });
    await pass(3000);
    const got = vi.fn();
    client.remoteConfig.downloadAllKeys(got);
    await pass(1000);
    expect(got).not.toHaveBeenCalled();
    client.flushQueues();
    await pass(1000);
    expect(got).toHaveBeenCalledTimes(1);
    await client.destroy();
  });
});

describe('the settings and remote config values of the new ID', () => {
  it.each([
    ['sent', () => {}],
    ['removed with flush_queues', () => Countly.flush_queues()],
    ['taken over by another tab', () => localStorage.removeItem(`${APP}/cly_queue`)],
  ])('are fetched once after the merge request was %s, with the next request that arrives', async (_, end) => {
    await start({ remote_config: true }).ready;
    await pass(1000);
    calls = [];
    down = true;
    Countly.change_id('second', true);
    await pass(3000);
    mergeIsLeft();
    expect(fetched()).toEqual([]);
    end();
    down = false;
    Countly.add_event({ key: 'later' });
    await pass(120000);
    expect(fetched().sort()).toEqual([`settings ${APP} second`, `values ${APP} second`]);
    expect(Countly.get_remote_config()).toEqual({ user: 'second' });
  });

  it('are fetched at once when no merge request is sent, as the server has tracking off', async () => {
    settings = '{"v":2,"t":1,"c":{"tracking":false}}';
    await start({ remote_config: true }).ready;
    await pass(1000);
    calls = [];
    Countly.change_id('second', true);
    await pass(1000);
    expect(calls).toEqual([`settings ${APP} second`, `values ${APP} second`]);
    expect(Countly.get_remote_config()).toEqual({ user: 'second' });
  });

  it('wait for every merge request', async () => {
    await start({ remote_config: true }).ready;
    await pass(1000);
    calls = [];
    down = true;
    Countly.change_id('second', true);
    Countly.change_id('third', true);
    down = false;
    await pass(120000);
    expect(calls.filter((call) => !call.startsWith('queue'))).toEqual([
      `merge ${APP} second`, ...calls.filter((call) => call === `merge ${APP} second`).slice(1), `merge ${APP} third`, `settings ${APP} third`, `values ${APP} third`,
    ]);
  });
});
