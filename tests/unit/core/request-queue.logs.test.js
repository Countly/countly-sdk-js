import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequestQueue } from '../../../src/core/request-queue.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createBus } from '../../../src/core/bus.js';
import { createBackoff } from '../../../src/core/backoff.js';
import { createLogger } from '../../../src/core/logger.js';
import { DEFAULT_CONFIG } from '../../../src/core/constants.js';

// Captures every dispatched (level, message) pair via the custom logger sink.
const setup = (cfgOverrides = {}, transportOpts = {}) => {
  const sink = vi.fn();
  const storage = memoryStorage();
  const transport = fakeTransport(transportOpts);
  const bus = createBus();
  const logger = createLogger({ appKey: 'K', logLevel: 'debug', logger: sink }).child('ModuleRequestQueue');
  const cfg = { appKey: 'K', maxQueueSize: 1000, ...cfgOverrides };
  const backoff = createBackoff(DEFAULT_CONFIG.backoff, () => cfg.maxQueueSize, logger);
  const queue = createRequestQueue({
    cfg, storage, transport, bus, logger, backoff,
    stamp: async (env) => ({ ...env.payload, app_key: cfg.appKey }),
    validator: () => true,
  });
  return { queue, sink, cfg };
};

const env = (id, payload = {}) => ({ id, url: '/i', method: 'POST', payload, enqueuedAt: Date.now(), validator: 'strict' });
const msgs = (sink) => sink.mock.calls.map(c => c[0]);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('request-queue lifecycle logs [ModuleRequestQueue]', () => {
  it('logs request completion at DEBUG with status + duration', async () => {
    const { queue, sink } = setup({}, { alwaysOk: true });
    queue.push(env(1, { events: [{ key: 'e' }] }));
    await queue.drainOnce();
    expect(msgs(sink).some(m => /^sendRequest, request completed status:\[200\], duration:\[/.test(m))).toBe(true);
  });

  it('logs a failed request at DEBUG with the status code', async () => {
    const { queue, sink } = setup({}, { responses: [{ status: 500, body: { result: 'Error' } }] });
    queue.push(env(1));
    await queue.drainOnce();
    expect(msgs(sink).some(m => /^sendRequest, request failed status:\[500\]/.test(m))).toBe(true);
  });
});
