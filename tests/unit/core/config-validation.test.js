import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const withLogs = (cfg) => {
  const logs = [];
  const client = createTestClient({ logger: (msg, level) => logs.push([level, msg]), ...cfg });
  return { client, logs };
};

describe('invalid config values are ignored with a warning (guide § Init Configuration, Invalid values)', () => {
  for (const value of [0, 500, -1, 'sixty', Number.NaN]) {
    it(`failTimeoutMs ${String(value)} keeps the 60 second cool-down`, () => {
      const { client, logs } = withLogs({ failTimeoutMs: value });
      expect(client.config.failTimeoutMs).toBe(60_000);
      expect(logs.some(([level, msg]) => level === 'warn' && msg.includes('failTimeoutMs'))).toBe(true);
    });
  }

  it('a cool-down of at least one second is used as given', () => {
    const { client, logs } = withLogs({ failTimeoutMs: 2000 });
    expect(client.config.failTimeoutMs).toBe(2000);
    expect(logs.some(([level, msg]) => level === 'warn' && msg.includes('failTimeoutMs'))).toBe(false);
  });

  for (const value of [0, 999, 'thirty']) {
    it(`requestTimeoutMs ${String(value)} keeps the 30 second timeout`, () => {
      const { client, logs } = withLogs({ requestTimeoutMs: value });
      expect(client.config.requestTimeoutMs).toBe(30_000);
      expect(logs.some(([level, msg]) => level === 'warn' && msg.includes('requestTimeoutMs'))).toBe(true);
    });
  }

  it('a failed request is retried after the cool-down, not on the next tick, when failTimeoutMs was 0', async () => {
    let calls = 0;
    const transport = { async send() { calls++; return { ok: false, status: 500, body: '', durationMs: 1 }; }, destroy() {} };
    const { client } = withLogs({ failTimeoutMs: 0, transport });
    await client.ready;
    client.addDirectRequest({ custom: 1 });
    await client._drainQueueOnce();
    await client._drainQueueOnce();
    await vi.advanceTimersByTimeAsync(1000);
    await client._drainQueueOnce();
    expect(calls).toBe(1);
  });
});

describe('legacy fail_timeout (seconds)', () => {
  const init = (cfg) => {
    const Countly = wireLegacyShim({ buildClient: (i) => createTestClient(i) });
    Countly.noHeartBeat = true;
    return Countly.init({ app_key: 'K', url: 'https://t.example', test_mode: true, ...cfg });
  };

  it('fail_timeout 5 is a five second cool-down', () => {
    expect(init({ fail_timeout: 5 }).client.config.failTimeoutMs).toBe(5000);
  });

  it('fail_timeout 0 is ignored, and the default 60 seconds is kept', () => {
    expect(init({ fail_timeout: 0 }).client.config.failTimeoutMs).toBe(60_000);
  });
});
