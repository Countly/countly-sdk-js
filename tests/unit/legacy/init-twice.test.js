import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(events());

describe('init is called once (guide § General SDK Structure, Initialization)', () => {
  it('a second init with the same app key returns the running instance with a warning and changes nothing', async () => {
    const logs = [];
    const logger = (msg, level) => logs.push([level, msg]);
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const first = Countly.init({ app_key: 'K', url: 'https://first.example', test_mode: true, logger });
    await first.ready;
    const second = Countly.init({ app_key: 'K', url: 'https://second.example', test_mode: true, logger });
    expect(second).toBe(first);
    expect(Countly.i.K).toBe(first);
    expect(first.config.url).toBe('https://first.example');
    expect(logs.some(([l, m]) => l === 'warn' && /already initialized/.test(m))).toBe(true);
  });

  it('init after halt starts a new instance', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const first = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    await first.ready;
    Countly.halt();
    const second = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true });
    expect(second).not.toBe(first);
  });
});
