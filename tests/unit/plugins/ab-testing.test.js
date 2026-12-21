import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const queued = (client, method) => client.snapshotQueues().rq.filter((e) => e.payload.method === method);

describe('ab-testing plugin', () => {
  it('enrollIntoABTestsForKeys queues method=ab for /o/sdk instead of sending it right away', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    client.abTesting.enrollIntoABTestsForKeys(['key_a', 'key_b']);
    expect(transport.sent).toHaveLength(0);
    const [env] = queued(client, 'ab');
    expect(env.url).toBe('/o/sdk');
    expect(env.payload.keys).toBe('["key_a","key_b"]');
  });

  it('the queued enroll request reaches /o/sdk when the queue is sent', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    client.abTesting.enrollIntoABTestsForKeys(['key_a']);
    await client.flush();
    const sent = transport.sent.find((r) => r.payload.method === 'ab');
    expect(sent.url).toBe('https://test.count.ly/o/sdk');
    expect(sent.payload.app_key).toBe('TEST_KEY');
  });

  it('exitABTestsForKeys queues method=ab_opt_out for /i, with keys only when given', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    client.abTesting.exitABTestsForKeys();
    client.abTesting.exitABTestsForKeys(['x']);
    expect(transport.sent).toHaveLength(0);
    const [all, some] = queued(client, 'ab_opt_out');
    expect(all.url).toBe('/i');
    expect(all.payload.keys).toBeUndefined();
    expect(some.url).toBe('/i');
    expect(some.payload.keys).toBe('["x"]');
  });

  it('exitABTestsForKeys with keys given but none valid is ignored with a warning, so the user stays in every test', async () => {
    const lines = [];
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true, logLevel: 'verbose', logger: (message, level) => lines.push([level, message]) })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    client.abTesting.exitABTestsForKeys(['', 5]);
    client.abTesting.exitABTestsForKeys('key_a');
    client.abTesting.exitABTestsForKeys(['', 'key_b']);
    client.abTesting.exitABTestsForKeys([]);
    const exits = queued(client, 'ab_opt_out');
    expect(exits.map((e) => e.payload.keys)).toEqual(['["key_b"]', undefined]);
    const ignored = lines.filter(([level, message]) => level === 'warn' && message.includes('exitABTestsForKeys, no valid key is given'));
    expect(ignored).toHaveLength(2);
  });

  it('getAllExperimentInfo returns a Map keyed by experiment id', async () => {
    const experiments = [
      { id: 'exp1', name: 'A', currentVariant: 'v1', variants: { v1: {}, v2: {} } },
      { id: 'exp2', name: 'B', currentVariant: 'v3', variants: { v3: {} } },
    ];
    const transport = fakeTransport({ responses: [{ status: 200, body: experiments }] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    const map = await client.abTesting.getAllExperimentInfo();
    expect(map).toBeInstanceOf(Map);
    expect(map.size).toBe(2);
    expect(map.get('exp1').currentVariant).toBe('v1');
    expect(map.get('exp2').name).toBe('B');
    expect(transport.sent[0].payload.method).toBe('ab_fetch_experiments');
  });

  it('enrollIntoVariant sends method=ab_enroll_variant to /i right away, also while the queue is held', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: 'Success' } }] });
    const client = createTestClient({ transport, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    await client.abTesting.enrollIntoVariant('feature_x', 'v_a');
    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0].url).toBe('https://test.count.ly/i');
    expect(transport.sent[0].payload).toMatchObject({
      method:  'ab_enroll_variant',
      key:     'feature_x',
      variant: 'v_a',
    });
  });

  it('enrollIntoVariant resolves to false and reports an error when the server does not answer {"result":"Success"}', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { result: 'Variant not found' } }, { status: 200, body: { result: 'Variant not found' } }] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    await expect(client.abTesting.enrollIntoVariant('feature_x', 'v_a')).resolves.toBe(false);
    const [requestResult, error] = await new Promise((resolve) => client.abTesting.enrollIntoVariant('feature_x', 'v_a', (...args) => resolve(args)));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/not successful/);
  });

  it('a successful enrollIntoVariant deletes the stored remote config values', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { x: 'old' } },
      { status: 200, body: { result: 'Success' } },
    ] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();
    await client.remoteConfig.fetch();
    expect(client.remoteConfig.get('x')).toBe('old');

    await client.abTesting.enrollIntoVariant('x', 'v2');
    expect(client.remoteConfig.getAll()).toEqual({});
  });

  it('with automatic triggers a successful enrollIntoVariant downloads all values again', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { x: 'old' } },
      { status: 200, body: { result: 'Success' } },
      { status: 200, body: { x: 'new' } },
    ] });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;
    await settle();
    expect(client.remoteConfig.get('x')).toBe('old');

    await client.abTesting.enrollIntoVariant('x', 'v2');
    await settle();
    expect(client.remoteConfig.get('x')).toBe('new');
  });

  it('enrollIntoABTestsForKeys does not download remote config, even with automatic triggers', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { x: 'old' } },
    ] });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;
    await settle();
    const before = transport.sent.length;

    client.abTesting.enrollIntoABTestsForKeys(['x']);
    await settle();
    expect(transport.sent).toHaveLength(before);
    expect(client.remoteConfig.get('x')).toBe('old');
  });

  it('downloadVariantInformation stores the variant names of each key', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: {
      key1: [{ name: 'variant1', value: 'value1' }, { name: 'variant2', value: 'value2' }],
      key2: [{ name: 'variant1', value: 'value1' }],
    } }] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    await client.abTesting.downloadVariantInformation();
    expect(transport.sent[0].url).toBe('https://test.count.ly/o/sdk');
    expect(transport.sent[0].payload.method).toBe('ab_fetch_variants');
    expect(client.abTesting.getAllVariants()).toEqual({ key1: ['variant1', 'variant2'], key2: ['variant1'] });
    expect(client.abTesting.getVariantsForKey('key1')).toEqual(['variant1', 'variant2']);
    expect(client.abTesting.getVariantsForKey('missing')).toBeNull();
  });

  it('is a no-op when temporary device id is in use', async () => {
    const transport = fakeTransport();
    const client = createTestClient({ transport, offlineMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();

    client.abTesting.enrollIntoABTestsForKeys(['k']);
    client.abTesting.exitABTestsForKeys(['k']);
    await expect(client.abTesting.enrollIntoVariant('k', 'v')).resolves.toBe(false);
    const [requestResult, error] = await new Promise((resolve) => client.abTesting.enrollIntoVariant('k', 'v', (...args) => resolve(args)));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/blocked by (offline|temporary-id) gate/);
    expect(transport.sent).toHaveLength(0);
    expect(queued(client, 'ab')).toHaveLength(0);
    expect(queued(client, 'ab_opt_out')).toHaveLength(0);

    await expect(client.abTesting.getAllExperimentInfo()).resolves.toEqual(new Map());
    const [infoResult, infoError] = await new Promise((resolve) => client.abTesting.getAllExperimentInfo((...args) => resolve(args)));
    expect(infoResult).toBe('Error');
    expect(infoError).toMatch(/blocked by (offline|temporary-id) gate/);
  });

  it('getValueAndEnroll returns the value and queues an enroll for its key', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { color: 'blue' } },
    ] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();
    await client.remoteConfig.fetch();

    expect(client.abTesting.getValueAndEnroll('color')).toEqual({ value: 'blue', isCurrentUsersData: true });
    const [enroll] = queued(client, 'ab');
    expect(enroll.payload.keys).toBe('["color"]');
  });

  it('getValueAndEnroll omits enroll for an absent or invalid key', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    expect(client.abTesting.getValueAndEnroll('missing')).toEqual({ value: null, isCurrentUsersData: true });
    expect(client.abTesting.getValueAndEnroll('')).toEqual({ value: null, isCurrentUsersData: true });
    expect(queued(client, 'ab')).toHaveLength(0);
  });

  it('getAllValuesAndEnroll returns every stored value and enrolls all of their keys', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1, b: 'two' } }] });
    const client = createTestClient({ transport })
      .use(remoteConfig())
      .use(abTesting());
    await client.flush();
    await client.remoteConfig.fetch();

    expect(client.abTesting.getAllValuesAndEnroll()).toEqual({ a: { value: 1, isCurrentUsersData: true }, b: { value: 'two', isCurrentUsersData: true } });
    const [enroll] = queued(client, 'ab');
    expect(JSON.parse(enroll.payload.keys)).toEqual(['a', 'b']);
  });

  it('getAllValuesAndEnroll enrolls nothing when no value is stored', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, testMode: true })
      .use(remoteConfig())
      .use(abTesting());
    await client.ready;

    expect(client.abTesting.getAllValuesAndEnroll()).toEqual({});
    expect(queued(client, 'ab')).toHaveLength(0);
  });
});
