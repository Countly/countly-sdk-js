import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const buildClient = (init) => createTestClient(init).use(events());

/**
 * Start the legacy global with a device ID of the given type and call set_id.
 * @param {{ id: string, type: string }} state
 * @returns {Promise<{ instance: any, mergeRequests: any[] }>}
 */
const setIdFrom = async (state) => {
  const Countly = wireLegacyShim({ buildClient });
  Countly.noHeartBeat = true;
  const instance = Countly.init({ app_key: 'K', url: 'https://t.example', test_mode: true, initialDeviceState: state });
  await instance.ready;
  instance.set_id('logged-in-user');
  await vi.advanceTimersByTimeAsync(10);
  const mergeRequests = instance.client.snapshotQueues().rq.filter((env) => env.payload.old_device_id !== undefined);
  return { instance, mergeRequests };
};

describe('legacy set_id follows the setID rule (guide § Device ID Management, setID)', () => {
  it('an ID taken from the page URL (URL_PROVIDED) is changed without merge', async () => {
    const { instance, mergeRequests } = await setIdFrom({ id: 'url-visitor', type: 'url-provided' });
    expect(instance.client.deviceId).toBe('logged-in-user');
    expect(mergeRequests).toEqual([]);
  });

  it('a developer supplied ID is changed without merge', async () => {
    const { instance, mergeRequests } = await setIdFrom({ id: 'dev-id', type: 'developer-supplied' });
    expect(instance.client.deviceId).toBe('logged-in-user');
    expect(mergeRequests).toEqual([]);
  });

  it('an SDK generated ID is merged into the new one', async () => {
    const { instance, mergeRequests } = await setIdFrom({ id: 'generated-uuid', type: 'sdk-generated' });
    expect(instance.client.deviceId).toBe('logged-in-user');
    expect(mergeRequests.map((env) => [env.payload.old_device_id, env.payload.device_id])).toEqual([['generated-uuid', 'logged-in-user']]);
  });
});
