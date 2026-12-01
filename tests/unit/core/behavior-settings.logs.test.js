import { describe, it, expect, vi } from 'vitest';
import { createBehaviorSettings } from '../../../src/core/behavior-settings.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { createLogger } from '../../../src/core/logger.js';

const setup = (overrides = {}) => {
  const sink = vi.fn();
  const logger = createLogger({ appKey: 'K', logLevel: 'debug', logger: sink }).child('ModuleServerConfig');
  const sbs = createBehaviorSettings({
    appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
    deviceId: () => 'dev-1', storage: memoryStorage(), bus: createBus(),
    bootstrap: undefined, disabled: false, logger,
    ...overrides,
  });
  return { sbs, sink };
};
const find = (sink, level) => sink.mock.calls.filter(c => c[1] === level).map(c => c[0]);

describe('server config logs [ModuleServerConfig]', () => {
  it('logs the fetched config at DEBUG on success', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { rqs: 500 } } }] });
    const { sbs, sink } = setup({ transport });
    await sbs.fetchNow();
    expect(find(sink, 'debug').some(m => /^getAndSetServerConfig, config fetched successfully:\[/.test(m))).toBe(true);
  });

  it('logs a response body that is not valid JSON at DEBUG, like any failed request', async () => {
    // fakeTransport JSON-stringifies its body, so use a raw transport returning a
    // genuinely non-JSON body to exercise the parse-error path.
    const transport = { send: async () => ({ ok: true, status: 200, body: 'not-json<<', durationMs: 0 }) };
    const { sbs, sink } = setup({ transport });
    await sbs.fetchNow();
    expect(find(sink, 'debug').some(m => /^getAndSetServerConfig, had an issue while parsing the response:\[/.test(m))).toBe(true);
    expect(find(sink, 'error')).toEqual([]);
  });
});
