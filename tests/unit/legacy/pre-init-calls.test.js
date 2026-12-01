import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(events());
const keys = (instance) => instance.client.snapshotQueues().eq.map((e) => e.key);
const start = (Countly) => Countly.init({ app_key: 'K', url: 'https://t.example', test_mode: true, test_mode_eq: true });

describe('calls before init (guide § General SDK Structure, Initialization: browser SDKs queue them)', () => {
  it('a direct call before init is kept and runs after init, in order with Countly.q', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    Countly.q.push(['add_event', { key: 'first' }]);
    Countly.add_event({ key: 'second' });
    const instance = start(Countly);
    await instance.ready;
    expect(keys(instance)).toEqual(['first', 'second']);
  });

  it('a getter called before init answers without queuing anything', () => {
    const Countly = wireLegacyShim({ buildClient });
    expect(Countly.get_device_id()).toBeUndefined();
    expect(Countly.q).toEqual([]);
  });

  it('a call after halt waits for the next init, like a call before init', async () => {
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const first = start(Countly);
    await first.ready;
    Countly.halt();
    Countly.add_event({ key: 'after halt' });
    const second = start(Countly);
    await second.ready;
    expect(keys(second)).toEqual(['after halt']);
  });
});
