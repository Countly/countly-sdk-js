import { describe, it, expect, vi } from 'vitest';
import { createDeviceIdManager } from '../../../src/core/device-id.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { createBus } from '../../../src/core/bus.js';
import { createLogger } from '../../../src/core/logger.js';

const setup = (config = {}) => {
  const sink = vi.fn();
  const logger = createLogger({ appKey: 'K', logLevel: 'verbose', logger: sink }).child('ModuleDeviceId');
  const mgr = createDeviceIdManager({ appKey: 'K', storage: memoryStorage(), bus: createBus(), logger, deviceId: 'dev-1', ...config });
  return { mgr, sink };
};
const find = (sink, level) => sink.mock.calls.filter(c => c[1] === level).map(c => c[0]);

describe('device-id logs [ModuleDeviceId]', () => {
  it('logs setID entry at INFO', () => {
    const { mgr, sink } = setup();
    mgr.setID('new-dev');
    expect(find(sink, 'info').some(m => /^setID, changing the device id to:\[new-dev\]/.test(m))).toBe(true);
  });

  it('logs changeDeviceID entry at INFO with merge', () => {
    const { mgr, sink } = setup();
    mgr.changeDeviceID('changed', { merge: true });
    expect(find(sink, 'info').some(m => /^changeDeviceID, changing the device id to:\[changed\], merge:\[true\]/.test(m))).toBe(true);
  });
});
