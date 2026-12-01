import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';

afterEach(() => vi.restoreAllMocks());

const answering = (status, body) => ({ async send() { return { ok: status < 300, status, body, durationMs: 0 }; }, destroy() {} });
const withCallback = (run) => new Promise((resolve) => run((...args) => resolve(args)));

describe('Promise-returning methods never reject (guide § Conventions: no public method throws)', () => {
  it('feedback.getWidgets resolves to an empty list and tells its callback why, on a gate and on a failed answer', async () => {
    const offline = createTestClient({ offlineMode: true }).use(feedback());
    await offline.ready;
    await expect(offline.feedback.getWidgets()).resolves.toEqual([]);
    const [widgets, error] = await withCallback((cb) => offline.feedback.getWidgets(undefined, cb));
    expect(widgets).toEqual([]);
    expect(error).toMatch(/offline/);

    const refused = createTestClient({ transport: answering(500, 'oops') }).use(feedback());
    await refused.ready;
    const [list, reason] = await withCallback((cb) => refused.feedback.getWidgets(undefined, cb));
    expect(list).toEqual([]);
    expect(reason).toMatch(/500/);

    const garbled = createTestClient({ transport: answering(200, 'not-json<<') }).use(feedback());
    await garbled.ready;
    await expect(garbled.feedback.getWidgets()).resolves.toEqual([]);
  });

  it('feedback.getWidgets gives the list and a null error to its callback on success', async () => {
    const client = createTestClient({ transport: fakeTransport({ responses: [{ status: 200, body: { result: [{ _id: 'a', type: 'nps', name: 'A' }] } }] }) }).use(feedback());
    await client.ready;
    const [widgets, error] = await withCallback((cb) => client.feedback.getWidgets(undefined, cb));
    expect(widgets.map((w) => w._id)).toEqual(['a']);
    expect(error).toBeNull();
  });

  it('feedback.getWidgetData resolves to null and tells its callback why', async () => {
    const client = createTestClient({ transport: answering(500, 'oops') }).use(feedback());
    await client.ready;
    await expect(client.feedback.getWidgetData({ _id: 'w', type: 'nps' })).resolves.toBeNull();
    await expect(client.feedback.getWidgetData({})).resolves.toBeNull();
    await expect(client.feedback.getWidgetData({ _id: 'w', type: 'bogus' })).resolves.toBeNull();
    const [data, error] = await withCallback((cb) => client.feedback.getWidgetData({ _id: 'w', type: 'nps' }, cb));
    expect(data).toBeNull();
    expect(error).toMatch(/500/);
  });

  it('A/B downloads and the variant enrollment resolve to their empty value and report the result to their callback', async () => {
    const offline = createTestClient({ offlineMode: true }).use(remoteConfig()).use(abTesting());
    await offline.ready;
    await expect(offline.abTesting.getAllExperimentInfo()).resolves.toEqual(new Map());
    await expect(offline.abTesting.downloadVariantInformation()).resolves.toEqual({});
    await expect(offline.abTesting.enrollIntoVariant('k', 'v')).resolves.toBe(false);
    const [requestResult, error] = await withCallback((cb) => offline.abTesting.downloadVariantInformation(cb));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/offline/);

    const refused = createTestClient({ transport: fakeTransport({ responses: [{ status: 200, body: { result: 'Variant not found' } }] }) }).use(remoteConfig()).use(abTesting());
    await refused.ready;
    const [result, reason] = await withCallback((cb) => refused.abTesting.enrollIntoVariant('k', 'v', cb));
    expect(result).toBe('Error');
    expect(reason).toMatch(/not successful/);
    await expect(refused.abTesting.enrollIntoVariant('', 'v')).resolves.toBe(false);
  });

  it('a successful variant download and enrollment report Success', async () => {
    const transport = fakeTransport({ responses: [
      { status: 200, body: { key1: [{ name: 'v1' }] } },
      { status: 200, body: { result: 'Success' } },
    ] });
    const client = createTestClient({ transport }).use(remoteConfig()).use(abTesting());
    await client.ready;
    const [downloadResult, downloadError] = await withCallback((cb) => client.abTesting.downloadVariantInformation(cb));
    expect(downloadResult).toBe('Success');
    expect(downloadError).toBeNull();
    expect(client.abTesting.getAllVariants()).toEqual({ key1: ['v1'] });
    await expect(client.abTesting.enrollIntoVariant('key1', 'v1')).resolves.toBe(true);
  });

  it('remoteConfig.fetch resolves to the stored values and reports the failure to its callback', async () => {
    const client = createTestClient({ offlineMode: true }).use(remoteConfig());
    await client.ready;
    await expect(client.remoteConfig.fetch()).resolves.toEqual({});
    const [requestResult, error] = await withCallback((cb) => client.remoteConfig.fetch({}, cb));
    expect(requestResult).toBe('Error');
    expect(error).toMatch(/offline/);
  });

  it('uploadUserProfilePicture resolves when the image cannot be read, with a warning', async () => {
    const logs = [];
    const client = createTestClient({ logger: (msg, level) => logs.push([level, msg]) }).use(events()).use(users());
    await client.ready;
    const unreadable = { arrayBuffer: () => Promise.reject(new Error('disk')), type: 'image/png', name: 'a.png' };
    await expect(client.users.uploadUserProfilePicture(unreadable)).resolves.toBeUndefined();
    expect(logs.some(([level, message]) => level === 'warn' && /uploadUserProfilePicture/.test(message))).toBe(true);
    expect(client.snapshotQueues().rq).toEqual([]);
  });
});
