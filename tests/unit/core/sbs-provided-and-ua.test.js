import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

const UA = 'Mozilla/5.0 (Test)';
const routed = () => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (req.payload && req.payload.method === 'sc') return { ok: true, status: 200, body: '{"v":2,"t":1,"c":{}}', durationMs: 0 };
      if (req.payload && req.payload.method === 'rc') return { ok: true, status: 200, body: '{"a":1}', durationMs: 0 };
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('the browser user agent on every request (guide § Device Metrics: metrics with only _ua)', () => {
  it('the behavior settings fetch carries metrics with the user agent', async () => {
    const transport = routed();
    const client = createTestClient({ ua: UA, transport, disableSBSUpdates: false });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    const sc = transport.sent.find((r) => r.payload.method === 'sc');
    expect(sc.payload.metrics).toEqual({ _ua: UA });
  });

  it('a remote config fetch without the "metrics" consent carries only the user agent', async () => {
    const transport = routed();
    const client = createTestClient({ ua: UA, transport, requireConsent: true }).use(remoteConfig());
    await client.ready;
    client.giveConsent('remote-config');
    await client.remoteConfig.downloadAllKeys();
    const rc = transport.sent.find((r) => r.payload.method === 'rc');
    const metrics = typeof rc.payload.metrics === 'string' ? JSON.parse(rc.payload.metrics) : rc.payload.metrics;
    expect(metrics).toEqual({ _ua: UA });
  });
});

describe('provided behavior settings (guide § SDK Behavior Settings, setSDKBehaviorSettings)', () => {
  it('settings given as JSON text are used', async () => {
    const client = createTestClient({ behaviorSettings: '{"v":2,"t":1,"c":{"lkl":10}}' }).use(events());
    await client.ready;
    client.events.track({ key: 'a_very_long_event_key' });
    expect(client.snapshotQueues().eq.map((e) => e.key)).toEqual(['a_very_lo'.padEnd(10, 'n').slice(0, 10)]);
  });

  it('an invalid value is ignored with a warning, not an error', async () => {
    for (const value of ['{not json', 42, { v: 2 }]) {
      const lines = [];
      const client = createTestClient({ behaviorSettings: value, logger: (message, level) => lines.push([level, message]) });
      await client.ready;
      expect(lines.some(([level, message]) => level === 'warn' && /behavior settings/i.test(message))).toBe(true);
      expect(lines.some(([level, message]) => level === 'error' && /behavior settings/i.test(message))).toBe(false);
    }
  });
});
