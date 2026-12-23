import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('remote-config plugin', () => {
  it('fetch() resolves with cached map; get(key) returns value', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { foo: 'bar', n: 42 } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    const config = await client.remoteConfig.fetch();
    expect(config).toEqual({ foo: 'bar', n: 42 });
    expect(client.remoteConfig.get('foo')).toBe('bar');
    expect(client.remoteConfig.get('n')).toBe(42);
    expect(client.remoteConfig.getAll()).toEqual({ foo: 'bar', n: 42 });
  });

  it('fetch({ keys, omit_keys }) JSON-stringifies arrays in the request params', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch({ omit_keys: ['x', 'y'] });

    const sent = transport.sent;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://test.count.ly/o/sdk',
      method: 'POST',   // POST-by-default: forcePost defaults to true (legacy force_post parity)
      payload: expect.objectContaining({
        method:    'rc',
        app_key:   'TEST_KEY',
        omit_keys: '["x","y"]',
      }),
    });
  });

  it('fetch() stamps numeric t from the current device-id type (legacy #prepareRequest)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, deviceId: 'dev-rc' }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    expect(transport.sent[0].payload.device_id).toBe('dev-rc');
    expect(transport.sent[0].payload.t).toBe(0);          // developer-supplied → 0
  });

  it('fetch() resolves to the stored values and tells its callback about the consent error when remote-config consent is removed', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { foo: 'bar' } }] });
    const client = createTestClient({ transport, requireConsent: true, consent: ['remote-config'] }).use(remoteConfig()); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.flush();

    await client.removeConsent('remote-config');
    const [requestResult, error] = await new Promise((resolve) => client.remoteConfig.fetch({}, (...args) => resolve(args)));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/consent/);
    await expect(client.remoteConfig.fetch()).resolves.toEqual({});
    expect(transport.sent.filter((r) => r.payload.method === 'rc')).toHaveLength(0);
  });

  it('fetch() resolves to the stored values and sends nothing while offlineMode is on', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { foo: 'bar' } }] });
    const client = createTestClient({ transport, offlineMode: true }).use(remoteConfig());
    await client.flush();

    await expect(client.remoteConfig.fetch()).resolves.toEqual({});
    expect(transport.sent).toHaveLength(0);
  });

  it('clear() empties cache and removes storage entry', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { foo: 'bar' } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();
    expect(client.remoteConfig.get('foo')).toBe('bar');

    await client.remoteConfig.clear();
    expect(client.remoteConfig.get('foo')).toBeUndefined();
    expect(client.remoteConfig.getAll()).toEqual({});
    expect(await client.config.storage.get('countly:TEST_KEY:remote-config')).toBeNull();
  });

  // v2 surface
  it('downloadSpecificKeys / downloadOmittingKeys forward to fetch with stringified arrays', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { a: 1 } },
      { status: 200, body: { b: 2 } },
    ] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.downloadSpecificKeys(['a']);
    await client.remoteConfig.downloadOmittingKeys(['x', 'y']);
    expect(transport.sent[0].payload.keys).toBe('["a"]');
    expect(transport.sent[1].payload.omit_keys).toBe('["x","y"]');
  });

  it('registerDownloadCallback fires on success and failure; returns unsubscribe', async () => {
    const transport = fakeTransport({
      alwaysOk: false,
      responses: [
        { status: 200, body: { foo: 'bar' } },
        { status: 500, body: 'oops' },
        { status: 500, body: 'oops' },
      ],
    });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    const calls = [];
    const unsubscribe = client.remoteConfig.registerDownloadCallback((requestResult, error, fullValueUpdate, downloadedValues) => {
      calls.push({ requestResult, error, fullValueUpdate, downloadedValues });
    });

    await client.remoteConfig.fetch();
    await expect(client.remoteConfig.fetch()).resolves.toEqual({ foo: 'bar' });

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ requestResult: 'Success', error: null, fullValueUpdate: true, downloadedValues: { foo: { value: 'bar', isCurrentUsersData: true } } });
    expect(calls[1].requestResult).toBe('Error');
    expect(calls[1].error).toMatch(/status=500/);

    unsubscribe();
    // After unsubscribe no further callback fires
    await expect(client.remoteConfig.fetch()).resolves.toEqual({ foo: 'bar' });
    expect(calls).toHaveLength(2);
  });

  it('full fetch() REPLACES the cache (server-deleted keys disappear); partial merges', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { a: 1, b: 2 } },   // initial full
      { status: 200, body: { a: 9 } },          // partial (keys:['a']) → merge
      { status: 200, body: { a: 9 } },          // full again → replace (b gone)
    ] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();                  // full
    expect(client.remoteConfig.getAll()).toEqual({ a: 1, b: 2 });

    await client.remoteConfig.fetch({ keys: ['a'] });   // partial → merge
    expect(client.remoteConfig.getAll()).toEqual({ a: 9, b: 2 });

    await client.remoteConfig.fetch();                  // full → replace
    expect(client.remoteConfig.getAll()).toEqual({ a: 9 });
  });

  it('enrolls in A/B tests only with enrollABonRCDownload (oi=1); by default oi is left out', async () => {
    const tDefault = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const def = createTestClient({ transport: tDefault }).use(remoteConfig());
    await def.flush();
    await def.remoteConfig.fetch();
    expect(tDefault.sent[0].payload).not.toHaveProperty('oi');

    const tOn = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const on = createTestClient({ transport: tOn, enrollABonRCDownload: true }).use(remoteConfig());
    await on.flush();
    await on.remoteConfig.fetch();
    expect(tOn.sent[0].payload.oi).toBe(1);
  });

  it('the guide methods download, read RCData and clear the same values as fetch/get/getAll/clear (#7)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1, b: 2 } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    const outcome = await client.remoteConfig.downloadAllKeys();
    expect(outcome.requestResult).toBe('Success');
    expect(client.remoteConfig.getAll()).toEqual({ a: 1, b: 2 });
    expect(client.remoteConfig.getValue('a')).toEqual({ value: 1, isCurrentUsersData: true });
    expect(client.remoteConfig.getValues()).toEqual({ a: { value: 1, isCurrentUsersData: true }, b: { value: 2, isCurrentUsersData: true } });
    await client.remoteConfig.clearAll();
    expect(client.remoteConfig.getValues()).toEqual({});
    expect(client.remoteConfig.getAll()).toEqual({});
  });

  it('warns at install that useExplicitRcApi:false does not bring the earlier API back', async () => {
    const warnings = [];
    const logger = (message, level) => { if (level === 'warn') warnings.push(String(message)); };

    createTestClient({ logger }).use(remoteConfig({ useExplicitRcApi: false }));
    expect(warnings.some(w => /use_explicit_rc_api:false only enrolls in the A\/B tests/.test(w))).toBe(true);

    warnings.length = 0;
    createTestClient({ logger }).use(remoteConfig());
    expect(warnings.some(w => /use_explicit_rc_api/.test(w))).toBe(false);
  });

  it('downloaded values are the current user\'s; a device-id change releases them at once, also with merge', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { foo: 'bar' } },
      { status: 200, body: { foo: 'baz' } },
    ] });
    const client = createTestClient({ transport, enableRemoteConfigValueCaching: true }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();
    expect(client.remoteConfig.getValue('foo')).toEqual({ value: 'bar', isCurrentUsersData: true });

    // The merge download waits for the merge request, but the values are
    // marked as cached synchronously, which is all this test asserts.
    client.changeDeviceID('new-user', { merge: true });
    expect(client.remoteConfig.getValue('foo')).toEqual({ value: 'bar', isCurrentUsersData: false });
  });

  it('auto-refetches on DEVICE_ID_CHANGED bus event', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { foo: 'one' } },
      { status: 200, body: { foo: 'two' } },
    ] });
    const client = createTestClient({ transport }).use(remoteConfig({ autoFetchGate: () => true }));
    await client.flush();

    await client.remoteConfig.fetch();
    expect(client.remoteConfig.get('foo')).toBe('one');

    // Subscribe to capture the auto-refetch result.
    const seen = [];
    client.remoteConfig.registerDownloadCallback((requestResult, error, fullValueUpdate, downloadedValues) => {
      if (!error) seen.push(downloadedValues.foo.value);
    });

    // PR #50 merge-delay: a MERGE change now defers its
    // refetch by a coalesced 1 s. This test only cares that a change DOES
    // trigger a refetch, so use a non-merge change (immediate) to keep the
    // microtask-only assertion below valid.
    client.changeDeviceID('user-2', { merge: false });
    // Wait for the auto-refetch microtasks to settle. We don't need a real
    // setTimeout — the bus emit synchronously kicks off the fetch promise and
    // fakeTransport.send awaits zero ticks; just yield a few microtask turns.
    for (let i = 0; i < 5; i++) await Promise.resolve();

    expect(seen).toContain('two');
    expect(client.remoteConfig.getValue('foo')).toEqual({ value: 'two', isCurrentUsersData: true });
  });
});

describe('remote-config — device-id-change sequencing', () => {
  // The outer beforeEach/afterEach freeze/unfreeze time. These sequencing tests
  // need to (a) build the client + await ready under REAL timers (ready and the
  // heartbeat are timer-driven, and the per-test fake-timer guidance warns
  // against constructing under fake timers), then (b) drive the 1 s merge-delay
  // with fake timers. So each test calls `buildRc()` (real timers), then opts
  // into fake timers explicitly. The afterEach restores real timers.

  /**
   * Build a client with a `vi.fn()` transport spy and the remote-config plugin,
   * await readiness under REAL timers, then return the pieces. `cfg` overrides
   * reach createTestClient (e.g. `offlineMode: true`); `rcOpts` reach
   * remoteConfig(opts) (e.g. `autoFetchGate` / `useExplicitRcApi`).
   */
  const sendOrder = (transportSend) => transportSend.mock.calls.map(([r]) => (r.payload && r.payload.old_device_id !== undefined ? 'merge' : r.functionName));
  const settleMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 30));
  
  async function buildRc({ cfg = {}, rcOpts = {}, responses } = {}) {
    vi.useRealTimers();
    const transportSend = vi.fn(async () => ({
      ok: true, status: 200, body: '{"foo":"bar"}', durationMs: 0,
    }));
    if (responses) {
      let i = 0;
      transportSend.mockImplementation(async () => {
        const r = responses[Math.min(i, responses.length - 1)];
        i += 1;
        const ok = r.status >= 200 && r.status < 300;
        return { ok, status: r.status, body: JSON.stringify(r.body), durationMs: 0 };
      });
    }
    const transport = { send: transportSend, destroy() {} };
    // The new default autoFetchGate reads enableRemoteConfigAutomaticTriggers
    // (off here), so re-enable the device-id auto-fetch these sequencing tests
    // exercise via the autoFetchGate knob (NOT the flag — the flag would also
    // fire the init trigger and shift response/count assertions). A test that
    // passes its own autoFetchGate in rcOpts still overrides this.
    const client = createTestClient({ transport, ...cfg }).use(remoteConfig({ autoFetchGate: () => true, ...rcOpts }));
    await client.ready;
    return { client, transportSend };
  }

  it('merge:true change → cache cleared immediately; the download waits until the merge request was sent', async () => {
    const { client, transportSend } = await buildRc();
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.getAll()).toEqual({ foo: 'bar' });
    transportSend.mockClear();
    let releaseMerge = null;
    transportSend.mockImplementation((r) => {
      const answer = { ok: true, status: 200, body: r.functionName === 'fetch_remote_config_explicit' ? '{"foo":"bar"}' : '{"result":"Success"}', durationMs: 0 };
      if (r.payload && r.payload.old_device_id) return new Promise((resolve) => { releaseMerge = () => resolve(answer); });
      return Promise.resolve(answer);
    });

    client.changeDeviceID('new-id', { merge: true });
    expect(client.remoteConfig.getAll()).toEqual({});
    await settleMicrotasks();
    // the merge request goes out right away, as in countly-sdk-js; the download waits until it was sent
    expect(sendOrder(transportSend)).toEqual(['merge']);

    releaseMerge();
    await settleMicrotasks();
    expect(sendOrder(transportSend)).toEqual(['merge', 'fetch_remote_config_explicit']);
    expect(transportSend.mock.calls[1][0].payload.device_id).toBe('new-id');
  });

  it('two merge changes lead to ONE download, after the last merge request was sent', async () => {
    const { client, transportSend } = await buildRc();
    transportSend.mockClear();
    transportSend.mockImplementation(async (r) => ({ ok: true, status: 200, body: r.functionName === 'fetch_remote_config_explicit' ? '{"foo":"bar"}' : '{"result":"Success"}', durationMs: 0 }));

    client.changeDeviceID('a', { merge: true });
    client.changeDeviceID('b', { merge: true });
    await client.flush();
    await settleMicrotasks();
    expect(sendOrder(transportSend)).toEqual(['merge', 'merge', 'fetch_remote_config_explicit']);
    expect(transportSend.mock.calls[2][0].payload.device_id).toBe('b');
  });

  it('non-merge change fetches immediately (legacy :1622)', async () => {
    const { client, transportSend } = await buildRc();

    vi.useFakeTimers();
    transportSend.mockClear();

    client.changeDeviceID('fresh', { merge: false });
    // Immediate path — no 1 s wait. Settle the fetch microtasks.
    await vi.advanceTimersByTimeAsync(0);
    expect(transportSend).toHaveBeenCalledTimes(1);
    expect(transportSend.mock.calls[0][0].payload.device_id).toBe('fresh');
  });

  it('pending delayed fetch is cancelled on client destroy (legacy reset :1151-1154)', async () => {
    const { client, transportSend } = await buildRc();

    vi.useFakeTimers();
    transportSend.mockClear();

    client.changeDeviceID('new-id', { merge: true });        // schedules the 1 s delayed fetch
    await client.destroy();                                  // onDestroy clears the pending timer

    await vi.advanceTimersByTimeAsync(1500);
    expect(transportSend.mock.calls.filter(([r]) => r.functionName === 'fetch_remote_config_explicit')).toHaveLength(0); // no stray fetch fires post-destroy
  });

  it('autoFetchGate:false suppresses the change-driven fetch, the values are still cleared', async () => {
    const { client, transportSend } = await buildRc({ rcOpts: { autoFetchGate: () => false } });
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.getAll()).toEqual({ foo: 'bar' });
    expect(client.remoteConfig.getValue('foo').isCurrentUsersData).toBe(true);

    vi.useFakeTimers();
    transportSend.mockClear();

    client.changeDeviceID('new-id', { merge: true });
    expect(client.remoteConfig.getAll()).toEqual({});
    expect(client.remoteConfig.getValues()).toEqual({});

    await vi.advanceTimersByTimeAsync(1500);
    expect(transportSend.mock.calls.filter(([r]) => r.functionName === 'fetch_remote_config_explicit')).toHaveLength(0);
  });

  it('fetch is omitted while offline (temp id); subscribers are notified (guide RC §downloadAllKeys)', async () => {
    const { client, transportSend } = await buildRc({ cfg: { offlineMode: true } });
    expect(client.deviceId).toBe('[CLY]_temp_id');

    const calls = [];
    client.remoteConfig.registerDownloadCallback((requestResult, error) => { calls.push([requestResult, error]); });

    transportSend.mockClear();
    // offlineMode ⟺ temp id; the explicit offline gate is
    // checked first, so the reason is 'offline' rather than 'temporary-id'.
    await expect(client.remoteConfig.fetch()).resolves.toEqual({});
    expect(transportSend).not.toHaveBeenCalled();            // call omitted while offline
    expect(calls).toHaveLength(1);                           // subscriber still notified
    expect(calls[0][0]).toBe('Error');
    expect(calls[0][1]).toMatch(/offline/);
  });

  it('always sends method=rc, also with useExplicitRcApi:false', async () => {
    // Default (modern/explicit) client → method=rc.
    const def = await buildRc();
    def.transportSend.mockClear();
    await def.client.remoteConfig.fetch();
    expect(def.transportSend.mock.calls[0][0].payload.method).toBe('rc');

    const legacy = await buildRc({ rcOpts: { useExplicitRcApi: false } });
    legacy.transportSend.mockClear();
    await legacy.client.remoteConfig.fetch();
    expect(legacy.transportSend.mock.calls[0][0].payload.method).toBe('rc');
  });

  it('entering temp mode (enableOfflineMode) clears the values like a change without merge, fires no fetch, notifies no error', async () => {
    // Seed cache via a successful fetch.
    const seededValues = { foo: 'bar' };
    const { client, transportSend } = await buildRc({
      responses: [
        { status: 200, body: seededValues },
      ],
    });
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.getAll()).toEqual(seededValues);
    expect(client.remoteConfig.getValue('foo').isCurrentUsersData).toBe(true);

    // Register a subscriber spy to detect any spurious error notifications.
    const subscriberSpy = vi.fn();
    client.remoteConfig.registerDownloadCallback(subscriberSpy);

    // Clear transport spy AFTER the seed fetch.
    transportSend.mockClear();

    // Entering temp mode (enableOfflineMode) should NOT wipe cache, fire a
    // fetch, or notify subscribers with an error.
    client.enableOfflineMode();

    // Yield a few microtask turns to let any doomed fetch settle.
    for (let i = 0; i < 5; i++) await Promise.resolve();

    expect(transportSend).not.toHaveBeenCalled();
    expect(subscriberSpy).not.toHaveBeenCalled();
    expect(client.remoteConfig.getAll()).toEqual({});
    expect(client.remoteConfig.getValues()).toEqual({});
  });

  it('exiting temp mode refetches immediately (guide: download after exiting temp mode)', async () => {
    // Seed cache + enter offline mode.
    const { client, transportSend } = await buildRc({
      responses: [
        { status: 200, body: { foo: 'bar' } },
        { status: 200, body: { foo: 'baz' } },
      ],
    });
    await client.remoteConfig.fetch();
    client.enableOfflineMode();

    // Clear the spy so we can isolate the exit-mode refetch.
    transportSend.mockClear();

    client.disableOfflineMode('back-online');

    // The exit path uses a non-merge / immediate fetch — settle microtasks.
    for (let i = 0; i < 5; i++) await Promise.resolve();

    expect(transportSend).toHaveBeenCalledTimes(1);
    expect(transportSend.mock.calls[0][0].payload.device_id).toBe('back-online');
  });
});

describe('remote-config — automatic triggers (#1, default OFF)', () => {
  async function settle() { for (let i = 0; i < 6; i++) await Promise.resolve(); }

  it('init trigger: full fetch fires after ready when the flag is ON', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { foo: 'init' } }] });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true }).use(remoteConfig());
    await client.ready;
    await settle();
    expect(client.remoteConfig.get('foo')).toBe('init');
    expect(transport.sent.some(r => r.payload.method === 'rc')).toBe(true);
  });

  it('init trigger: no fetch when the flag is OFF (default)', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.ready;
    await settle();
    expect(transport.sent).toHaveLength(0);
  });

  it('init trigger: omitted in temporary-id mode even when flag ON', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true, offlineMode: true }).use(remoteConfig());
    await client.ready;
    await settle();
    expect(transport.sent).toHaveLength(0);
  });

  // An ignored visitor (bot / do-not-track) must
  // not fire the RC auto-trigger — it is a device_id-stamped /o/sdk send.
  it('init trigger: omitted under ignoreVisitor even when flag ON', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true, ignoreVisitor: true }).use(remoteConfig());
    await client.ready;
    await settle();
    expect(transport.sent).toHaveLength(0);
  });

  it('consent-granted trigger: fetches when remote-config consent is granted after init (flag ON)', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({
      transport, enableRemoteConfigAutomaticTriggers: true, requireConsent: true,
    }).use(remoteConfig());
    await client.ready;
    await settle();
    expect(transport.sent).toHaveLength(0);              // no consent yet → init fetch omitted

    client.giveConsent('remote-config');
    await settle();
    expect(transport.sent.some(r => r.payload.method === 'rc')).toBe(true);
  });

  it('consent-granted trigger: does NOT fetch when flag OFF', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, requireConsent: true }).use(remoteConfig());
    await client.ready;
    client.giveConsent('remote-config');
    await settle();
    expect(transport.sent).toHaveLength(0);
  });
});
