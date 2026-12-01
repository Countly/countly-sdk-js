import { createClient } from '../core/client.js';
import { memoryStorage } from './memory-storage.js';
import { fakeTransport } from './fake-transport.js';

export function createTestClient(overrides = {}) {
  return createClient({
    appKey: 'TEST_KEY',
    url: 'https://test.count.ly',
    storage: memoryStorage(),
    transport: fakeTransport({ alwaysOk: true }),
    disableHeartbeat: true,
    disableSBSUpdates: true,
    disableHealthCheck: true,
    ...overrides,
  });
}
