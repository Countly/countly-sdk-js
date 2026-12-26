import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('RC/AB fetch context params', () => {
  it('RC fetch stamps av from config appVersion', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, appVersion: '1.2.3' }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].payload.av).toBe('1.2.3');
  });

  it('RC fetch stamps av="0.0" by default (appVersion default) when not explicitly configured', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    // appVersion now defaults to "0.0" in the core (DEFAULT_CONFIG), so `av`
    // rides on every request — RC fetch included — matching the legacy wire.
    expect(transport.sent[0].payload.av).toBe('0.0');
  });

  it('RC fetch uses method=rc and enrolls nobody by default (no oi)', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    expect(transport.sent[0].payload.method).toBe('rc');
    expect(transport.sent[0].payload).not.toHaveProperty('oi');
  });

  it('RC fetch sends oi=1 with enrollABonRCDownload', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, enrollABonRCDownload: true }).use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    expect(transport.sent[0].payload.oi).toBe(1);
  });

  it('RC fetch stamps metrics (JSON string) from the metrics plugin when sessions consent is granted', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, appVersion: '1.2.3' })
      .use(metrics({ os: 'Android', autoCollectBrowserMetrics: false }))
      .use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    const { metrics: m } = transport.sent[0].payload;
    expect(typeof m).toBe('string');
    const parsed = JSON.parse(m);
    expect(parsed._os).toBe('Android');
    expect(parsed._app_version).toBe('1.2.3');
  });

  it('RC fetch omits metrics when sessions consent is NOT granted', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1 } }] });
    const client = createTestClient({ transport, requireConsent: true, consent: ['remote-config'] })
      .use(metrics({ os: 'Android', autoCollectBrowserMetrics: false }))
      .use(remoteConfig());
    await client.flush();

    await client.remoteConfig.fetch();

    expect(transport.sent[0].payload).not.toHaveProperty('metrics');
  });

  it('AB enroll stamps av from config appVersion', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: 'Success' } }] });
    const client = createTestClient({ transport, appVersion: '4.5.6' })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    client.abTesting.enrollIntoABTestsForKeys(['key_a', 'key_b']);
    await client.flush();

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].payload).toMatchObject({ method: 'ab', av: '4.5.6' });
  });

  it('shim maps legacy rc_automatic_optin_for_ab:true to enrollABonRCDownload (oi=1)', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const buildClient = (init) =>
      createTestClient({ transport, ...init }).use(remoteConfig()).use(events());
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({
      app_key: 'K',
      url: 'https://t',
      rc_automatic_optin_for_ab: true,
    });
    await client.flush();
    await client.remoteConfig.fetch();

    expect(client.config.enrollABonRCDownload).toBe(true);
    expect(client.config).not.toHaveProperty('rc_automatic_optin_for_ab');
    expect(transport.sent.find((r) => r.payload.method === 'rc').payload.oi).toBe(1);
  });

  it('legacy fetch_remote_config sends method=rc, with oi only when use_explicit_rc_api:false asks for the API that always enrolled', async () => {
    const downloadWith = async (options) => {
      const transport = fakeTransport({ alwaysOk: true });
      const buildClient = (init) =>
        createTestClient({ transport, ...init }).use(remoteConfig({ useExplicitRcApi: init.useExplicitRcApi })).use(events());
      const Countly = wireLegacyShim({ buildClient });
      const client = Countly.init({ app_key: 'K', url: 'https://t', ...options });
      await client.flush();
      Countly.fetch_remote_config(() => {});
      await vi.advanceTimersByTimeAsync(0);
      const { method, oi } = transport.sent.find((r) => r.url.endsWith('/o/sdk')).payload;
      return [method, oi];
    };
    expect(await downloadWith({})).toEqual(['rc', undefined]);
    expect(await downloadWith({ use_explicit_rc_api: true })).toEqual(['rc', undefined]);
    expect(await downloadWith({ use_explicit_rc_api: false })).toEqual(['rc', 1]);
  });
});
