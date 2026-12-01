import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { createBackoff } from '../../../src/core/backoff.js';
import { events } from '../../../src/plugins/events/index.js';
import { feedback } from '../../../src/plugins/feedback/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

const T = 1716800000000;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(T)); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

const withLogs = (cfg = {}) => {
  const logs = [];
  const client = createTestClient({ testMode: true, logger: (msg, level) => logs.push([level, msg]), logLevel: 'verbose', ...cfg });
  return { client, logs };
};
const lastRequest = (client) => client.snapshotQueues().rq.at(-1);

describe('addDirectRequest (guide § Queue Operations)', () => {
  it('removes the reserved keys with a warning and marks the request with dr=1', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const { client, logs } = withLogs({ transport, testMode: false });
    await client.ready;
    client.addDirectRequest({ device_id: 'spoof', app_key: 'other', timestamp: 1, checksum256: 'x', custom: 'kept' });
    await client.flush();
    const { payload } = transport.sent.find((r) => r.payload.custom === 'kept');
    expect(payload).toMatchObject({ device_id: client.deviceId, app_key: 'TEST_KEY', custom: 'kept', dr: 1 });
    expect(payload.checksum256).toBeUndefined();
    expect(payload.timestamp).not.toBe(1);
    expect(logs.some(([l, m]) => l === 'warn' && /reserved/.test(m) && /device_id/.test(m))).toBe(true);
  });

  it('an empty map, or one that is empty without the reserved keys, is ignored with a warning', async () => {
    const { client, logs } = withLogs();
    await client.ready;
    client.addDirectRequest({});
    client.addDirectRequest({ device_id: 'spoof' });
    client.addDirectRequest('not a map');
    expect(client.snapshotQueues().rq).toEqual([]);
    expect(logs.filter(([l, m]) => l === 'warn' && /addDirectRequest/.test(m) && /ignored/.test(m))).toHaveLength(3);
    expect(logs.filter(([l]) => l === 'error')).toHaveLength(0);
  });

  it('values are sent as given, without the internal limits', async () => {
    const { client } = withLogs({ maxValueSize: 5 });
    await client.ready;
    client.addDirectRequest({ note: 'longer than five' });
    expect(lastRequest(client).payload.note).toBe('longer than five');
  });

  it('is ignored while the tracking switch of the server is off', async () => {
    const { client } = withLogs({ behaviorSettings: { c: { tracking: false } } });
    await client.ready;
    client.addDirectRequest({ custom: 'v' });
    expect(client.snapshotQueues().rq).toEqual([]);
  });
});

describe('changeServerUrl (guide § Changing the Server URL)', () => {
  it('accepts only http and https URLs; anything else is ignored with an error log', async () => {
    const { client, logs } = withLogs();
    await client.ready;
    client.changeServerUrl('javascript:alert(1)');
    client.changeServerUrl('ftp://files.example.com');
    expect(client.config.url).toBe('https://test.count.ly');
    expect(logs.filter(([l, m]) => l === 'error' && /changeServerUrl/.test(m))).toHaveLength(2);
  });

  it('removes every trailing slash', async () => {
    const { client } = withLogs();
    await client.ready;
    client.changeServerUrl('https://new.example.com///');
    expect(client.config.url).toBe('https://new.example.com');
  });

  it('downloads remote config from the new server when automatic triggers are on', async () => {
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, enableRemoteConfigAutomaticTriggers: true }).use(remoteConfig());
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    client.changeServerUrl('https://new.example.com');
    await vi.advanceTimersByTimeAsync(10);
    const rcFetches = transport.sent.filter((r) => r.payload.method === 'rc');
    expect(rcFetches.at(-1).url.startsWith('https://new.example.com/')).toBe(true);
  });

  it('feedback widgets opened after the change load from the new server', async () => {
    const client = createTestClient().use(events()).use(feedback());
    await client.ready;
    client.changeServerUrl('https://new.example.com');
    client.feedback.presentWidget({ _id: 'W1', type: 'nps' });
    const iframe = document.querySelector('#countly-surveys-iframe');
    expect(iframe.src.startsWith('https://new.example.com/')).toBe(true);
  });
});

describe('backoff boundaries (guide § Backoff Mechanism)', () => {
  const cfg = { enabled: true, acceptedTimeoutMs: 10_000, queueFullnessRatio: 0.5, requestAgeHours: 24, pauseMs: 60_000 };

  it('a response time equal to the accepted timeout starts the backoff', () => {
    const backoff = createBackoff(cfg, () => 1000);
    backoff.recordResponseTime(10_000);
    backoff.check({ queueLength: 0, enqueuedAt: T });
    expect(backoff.isPaused()).toBe(true);
  });

  it('a queue filled exactly to the accepted share still starts the backoff', () => {
    const backoff = createBackoff(cfg, () => 1000);
    backoff.recordResponseTime(20_000);
    backoff.check({ queueLength: 500, enqueuedAt: T });
    expect(backoff.isPaused()).toBe(true);
  });

  it('a request exactly as old as the accepted age still starts the backoff', () => {
    const backoff = createBackoff(cfg, () => 1000);
    backoff.recordResponseTime(20_000);
    backoff.check({ queueLength: 0, enqueuedAt: T - 24 * 3600 * 1000 });
    expect(backoff.isPaused()).toBe(true);
  });
});
