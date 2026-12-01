// PR#39 tail (countly-sdk-js): every request carries hour/dow/tz. The queued
// path stamps them in the request builder; the RC DIRECT fetch built its
// payload by hand and skipped them — legacy's #prepareRequest-built RC fetch
// carries all three.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('remote-config direct fetch time fields', () => {
  it('stamps hour/dow/tz on the rc payload like queued requests', async () => {
    const client = createTestClient().use(remoteConfig());
    await client.ready;
    await client.remoteConfig.fetch();
    const sent = inspectRequests(client.config.transport).sent;
    const rc = sent.find((r) => r.payload.method === 'rc');
    expect(rc).toBeDefined();
    const d = new Date(1716800000000);
    expect(rc.payload.hour).toBe(d.getHours());
    expect(rc.payload.dow).toBe(d.getDay());
    expect(rc.payload.tz).toBe(-d.getTimezoneOffset());
  });
});
