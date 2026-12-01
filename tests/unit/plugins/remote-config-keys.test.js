import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => {
  const logs = [];
  const transport = fakeTransport({ responses: [{ status: 200, body: { a: 1, b: 2 } }] });
  const client = createTestClient({ transport, logger: (msg, level) => logs.push([level, msg]) }).use(remoteConfig());
  return { client, transport, logs };
};
const rcRequests = (transport) => transport.sent.filter((r) => /\/o\/sdk$/.test(r.url) && r.payload.method === 'rc');

describe('partial remote config downloads (guide § Remote Config, downloadSpecificKeys / downloadOmittingKeys)', () => {
  for (const [name, call] of [
    ['downloadSpecificKeys([])', (rc) => rc.downloadSpecificKeys([])],
    ['downloadOmittingKeys([])', (rc) => rc.downloadOmittingKeys([])],
    ['downloadSpecificKeys() without a list', (rc) => rc.downloadSpecificKeys()],
    ['downloadSpecificKeys with only invalid keys', (rc) => rc.downloadSpecificKeys(['', null, 5])],
  ]) {
    it(`${name} behaves like downloadAllKeys`, async () => {
      const { client, transport } = setup();
      await client.ready;
      const outcome = await call(client.remoteConfig);
      const [request] = rcRequests(transport);
      expect(request).toBeDefined();
      expect(request.payload.keys).toBeUndefined();
      expect(request.payload.omit_keys).toBeUndefined();
      expect(outcome.fullValueUpdate).toBe(true);
      expect(client.remoteConfig.getAll()).toEqual({ a: 1, b: 2 });
    });
  }

  it('invalid items of a key list are ignored with a warning, and the other keys are used', async () => {
    const { client, transport, logs } = setup();
    await client.ready;
    await client.remoteConfig.downloadSpecificKeys(['a', '', null, 5]);
    const [request] = rcRequests(transport);
    expect(request.payload.keys).toBe('["a"]');
    expect(logs.filter(([level, msg]) => level === 'warn' && msg.startsWith('downloadSpecificKeys'))).toHaveLength(3);
  });
});
