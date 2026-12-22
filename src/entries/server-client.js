import { createClient as createCore } from '../core/client.js';
import { DeviceIdType } from '../core/constants.js';
import { browserStorage, memoryBackend } from '../adapters/browser/storage.js';

/**
 * Whether the code runs on a server, for example where a framework renders the
 * pages. Pages and web workers have a location, server runtimes have none.
 * @returns {boolean}
 */
export const onServer = () => typeof location === 'undefined';

/**
 * A client for the render of a page on a server, so that the same code runs
 * there and in the browser. It takes every plugin and has every function, but
 * it records, stores and sends nothing and starts no timer: a rendered page is
 * no visit.
 * @param {Partial<import('./client-types.js').CountlyConfig>} config
 * @returns {import('./client-types.js').CountlyClient}
 */
export function createServerClient(config) {
  return createCore({
    ...config,
    // a fixed ID, as some servers refuse random values while a module loads
    initialDeviceState: { id: 'server', type: DeviceIdType.SDK_GENERATED },
    storage: browserStorage(memoryBackend()),
    transport: { send: async () => ({ ok: false, status: 0, body: '', durationMs: 0 }) },
    ignoreVisitor: true,
    manualSessionControl: true,
    disableHeartbeat: true,
    disableHealthCheck: true,
    disableSBSUpdates: true,
  });
}
