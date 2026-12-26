import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { remoteConfig, RequestResult } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';
import Countly from '../../../src/legacy/index.js';

const fresh = (value) => ({ value, isCurrentUsersData: true });
const cached = (value) => ({ value, isCurrentUsersData: false });

const answers = (...bodies) => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      const next = bodies.length > 1 ? bodies.shift() : bodies[0];
      if (next instanceof Error) return { ok: false, status: 0, body: '', durationMs: 0, error: next };
      if (typeof next === 'number') return { ok: false, status: next, body: '', durationMs: 0 };
      return { ok: true, status: 200, body: JSON.stringify(next), durationMs: 0 };
    },
    destroy() {},
  };
};
const rcRequests = (transport) => transport.sent.filter((r) => r.payload && r.payload.method === 'rc');

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('reading values (guide § Remote Config, getValues and getValue)', () => {
  it('getValue and getValues return RCData; a key that is not stored gives a null value of the current user', async () => {
    const client = createTestClient({ transport: answers({ a: 1, b: { c: [true] } }) }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    expect(client.remoteConfig.getValue('a')).toEqual(fresh(1));
    expect(client.remoteConfig.getValues()).toEqual({ a: fresh(1), b: fresh({ c: [true] }) });
    expect(client.remoteConfig.getValue('missing')).toEqual(fresh(null));
  });
});

describe('download callbacks (guide § Remote Config, RCDownloadCallback)', () => {
  it('a full download gives Success, no error, fullValueUpdate true and the downloaded values', async () => {
    const client = createTestClient({ transport: answers({ a: 1, b: 2 }) }).use(remoteConfig());
    await client.flush();
    const callback = vi.fn();
    const outcome = await client.remoteConfig.downloadAllKeys(callback);
    expect(RequestResult).toEqual({ Success: 'Success', NetworkIssue: 'NetworkIssue', Error: 'Error' });
    expect(callback).toHaveBeenCalledWith('Success', null, true, { a: fresh(1), b: fresh(2) });
    expect(outcome).toEqual({ requestResult: 'Success', error: null, fullValueUpdate: true, downloadedValues: { a: fresh(1), b: fresh(2) } });
  });

  it('a partial download gives fullValueUpdate false and only the values it returned (the delta)', async () => {
    const client = createTestClient({ transport: answers({ a: 1, b: 2 }, { b: 3 }) }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    const callback = vi.fn();
    await client.remoteConfig.downloadSpecificKeys(['b', 'gone'], callback);
    expect(callback).toHaveBeenCalledWith('Success', null, false, { b: fresh(3) });
    expect(client.remoteConfig.getValues()).toEqual({ a: fresh(1), b: fresh(3) });
  });

  it('a server that cannot be reached gives NetworkIssue; a failed answer gives Error', async () => {
    const client = createTestClient({ transport: answers(new Error('net down'), 500) }).use(remoteConfig());
    await client.flush();
    const callback = vi.fn();
    await client.remoteConfig.downloadAllKeys(callback);
    await client.remoteConfig.downloadOmittingKeys(['x'], callback);
    expect(callback.mock.calls.map((c) => [c[0], typeof c[1], c[2], c[3]])).toEqual([
      ['NetworkIssue', 'string', true, {}],
      ['Error', 'string', false, {}],
    ]);
  });

  it('a download that cannot start (no consent) gives Error and sends nothing', async () => {
    const transport = answers({ a: 1 });
    const client = createTestClient({ transport, requireConsent: true }).use(remoteConfig());
    await client.flush();
    const callback = vi.fn();
    const outcome = await client.remoteConfig.downloadAllKeys(callback);
    expect(outcome.requestResult).toBe('Error');
    expect(outcome.error).toMatch(/consent/);
    expect(callback).toHaveBeenCalledWith('Error', expect.stringMatching(/consent/), true, {});
    expect(rcRequests(transport)).toHaveLength(0);
  });

  it('registered callbacks hear every download until removeDownloadCallback removes them', async () => {
    const client = createTestClient({ transport: answers({ a: 1 }) }).use(remoteConfig());
    await client.flush();
    const registered = vi.fn();
    client.remoteConfig.registerDownloadCallback(registered);
    await client.remoteConfig.downloadAllKeys();
    client.remoteConfig.removeDownloadCallback(registered);
    await client.remoteConfig.downloadAllKeys();
    expect(registered).toHaveBeenCalledTimes(1);
    expect(registered).toHaveBeenCalledWith('Success', null, true, { a: fresh(1) });
  });

  it('the global callback from the config hears the automatic download at the end of init', async () => {
    const global = vi.fn();
    const client = createTestClient({ transport: answers({ a: 1 }), enableRemoteConfigAutomaticTriggers: true, remoteConfigGlobalCallback: global })
      .use(remoteConfig());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(global).toHaveBeenCalledWith('Success', null, true, { a: fresh(1) });
  });

  it('a callback that throws is logged and the others are still notified', async () => {
    const logs = [];
    const client = createTestClient({ transport: answers({ a: 1 }), logger: (...a) => logs.push(a), logLevel: 'verbose' }).use(remoteConfig());
    await client.flush();
    const second = vi.fn();
    client.remoteConfig.registerDownloadCallback(() => { throw new Error('app bug'); });
    client.remoteConfig.registerDownloadCallback(second);
    await client.remoteConfig.downloadAllKeys();
    expect(second).toHaveBeenCalledTimes(1);
    expect(logs.some((args) => args.some((a) => typeof a === 'string' && /app bug/.test(a)))).toBe(true);
  });
});

describe('value caching (guide § Remote Config, enableRemoteConfigValueCaching)', () => {
  it('without caching the values are deleted after a device ID change', async () => {
    const client = createTestClient({ transport: answers({ a: 1 }) }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    client.changeDeviceID('next-user');
    expect(client.remoteConfig.getValues()).toEqual({});
  });

  it('with caching they are kept and marked as not the current user\'s; a full download replaces them all', async () => {
    const client = createTestClient({ transport: answers({ a: 1, b: 2 }, { b: 5 }, { c: 3 }), enableRemoteConfigValueCaching: true })
      .use(remoteConfig());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    client.changeDeviceID('next-user');
    expect(client.remoteConfig.getValues()).toEqual({ a: cached(1), b: cached(2) });
    await client.remoteConfig.downloadSpecificKeys(['b']);
    expect(client.remoteConfig.getValues()).toEqual({ a: cached(1), b: fresh(5) });
    await client.remoteConfig.downloadAllKeys();
    expect(client.remoteConfig.getValues()).toEqual({ c: fresh(3) });
  });

  it('with caching the values are marked as cached after a successful testingEnrollIntoVariant', async () => {
    const transport = answers({ a: 1 }, { result: 'Success' });
    const client = createTestClient({ transport, enableRemoteConfigValueCaching: true }).use(remoteConfig()).use(abTesting());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    await client.abTesting.enrollIntoVariant('a', 'Variant A');
    expect(client.remoteConfig.getValues()).toEqual({ a: cached(1) });
  });

  it('clearAll deletes the cached values too', async () => {
    const client = createTestClient({ transport: answers({ a: 1 }), enableRemoteConfigValueCaching: true }).use(remoteConfig());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    client.changeDeviceID('next-user');
    await client.remoteConfig.clearAll();
    expect(client.remoteConfig.getValues()).toEqual({});
  });
});

describe('storage (guide § Remote Config, Storage)', () => {
  it('values are stored as {key: {v, c}} with c 1 for fresh and 0 for cached values, and read back so after a reload', async () => {
    const storage = memoryStorage();
    const first = createTestClient({ storage, transport: answers({ a: 1, b: 'x' }, { b: 'y' }), enableRemoteConfigValueCaching: true }).use(remoteConfig());
    await first.flush();
    await first.remoteConfig.downloadAllKeys();
    first.changeDeviceID('next-user');
    await first.remoteConfig.downloadSpecificKeys(['b']);
    await first.flush();
    expect(JSON.parse(await storage.get('countly:TEST_KEY:remote-config'))).toEqual({ a: { v: 1, c: 0 }, b: { v: 'y', c: 1 } });

    const second = createTestClient({ storage, deviceId: 'next-user', transport: answers({}), enableRemoteConfigValueCaching: true }).use(remoteConfig());
    await second.flush();
    expect(second.remoteConfig.getValues()).toEqual({ a: cached(1), b: fresh('y') });
  });

  it('with storage that is read asynchronously, the stored values stay the current user\'s after a restart', async () => {
    const storage = memoryStorage();
    const first = createTestClient({ storage, transport: answers({ a: 1 }) }).use(remoteConfig());
    await first.flush();
    await first.remoteConfig.downloadAllKeys();
    await first.flush();

    for (const caching of [false, true]) {
      const transport = answers({ a: 2 });
      const next = createTestClient({ storage, transport, enableRemoteConfigValueCaching: caching }).use(remoteConfig());
      await next.flush();
      expect(next.deviceId).toBe(first.deviceId);
      expect(next.remoteConfig.getValues()).toEqual({ a: fresh(1) });
      expect(rcRequests(transport)).toHaveLength(0);
    }
  });
});

describe('A/B testing readers (guide § A/B Testing, getValueAndEnroll and getAllValuesAndEnroll)', () => {
  it('return RCData like getValue and getValues', async () => {
    const client = createTestClient({ transport: answers({ color: 'blue' }) }).use(remoteConfig()).use(abTesting());
    await client.flush();
    await client.remoteConfig.downloadAllKeys();
    expect(client.abTesting.getValueAndEnroll('color')).toEqual(fresh('blue'));
    expect(client.abTesting.getValueAndEnroll('missing')).toEqual(fresh(null));
    expect(client.abTesting.getAllValuesAndEnroll()).toEqual({ color: fresh('blue') });
  });
});

describe('legacy API (Web SDK parity)', () => {
  it('fetch_remote_config and the remote_config init callback keep receiving (error, all values)', async () => {
    vi.useRealTimers();
    localStorage.clear();
    const initCallback = vi.fn();
    const handler = (req) => ({ status: 200, responseText: req.params && req.params.method === 'rc' ? '{"a":1}' : '{"result":"Success"}' });
    const inst = Countly.init({
      app_key: 'RC_GUIDE_KEY', url: 'https://try.count.ly', disable_sdk_behavior_settings_updates: true,
      remote_config: initCallback, fake_request_handler: handler,
    });
    try {
      await inst.ready;
      await vi.waitFor(() => expect(initCallback).toHaveBeenCalled());
      expect(initCallback).toHaveBeenCalledWith(false, { a: 1 });
      const fetched = await new Promise((resolve) => Countly.fetch_remote_config((err, configs) => resolve([err, configs])));
      expect(fetched).toEqual([false, { a: 1 }]);
      expect(Countly.get_remote_config()).toEqual({ a: 1 });
      expect(Countly.get_remote_config('a')).toBe(1);
    } finally {
      await Countly.halt();
      localStorage.clear();
    }
  });
});
