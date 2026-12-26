import { createClient as createCore } from '../core/client.js';
import { DeviceIdType } from '../core/constants.js';
import { isUsableDeviceId } from '../core/device-id.js';
import { browserStorage, memoryBackend } from '../adapters/browser/storage.js';

/**
 * Whether the code runs on a server, for example where a framework renders the
 * pages. Pages and web workers have a location, server runtimes have none.
 * @returns {boolean}
 */
export const onServer = () => typeof location === 'undefined';

/** The device ID of a client that was not given one: only the browser of the visitor knows it. */
const UNKNOWN_ID = 'server';

/**
 * A client for the render of a page on a server, so that the same code runs
 * there and in the browser. It takes every plugin and has every function, but
 * it records, stores and sends nothing and starts no timer: a rendered page is
 * no visit. Without a `deviceId` in the config its device ID is empty, so that
 * a link the server renders names no visitor.
 * @param {Partial<import('./client-types.js').CountlyConfig>} config
 * @returns {import('./client-types.js').CountlyClient}
 */
export function createServerClient(config) {
  const given = config?.deviceId;
  const client = createCore({
    ...config,
    // a fixed ID, as some servers refuse random values while a module loads
    ...(isUsableDeviceId(given) || Number.isFinite(given) ? {} : { freshDeviceState: { id: UNKNOWN_ID, type: DeviceIdType.SDK_GENERATED } }),
    storage: browserStorage(memoryBackend()),
    transport: { send: async () => ({ ok: false, status: 0, body: '', durationMs: 0 }) },
    ignoreVisitor: true,
    manualSessionControl: true,
    disableHeartbeat: true,
    disableHealthCheck: true,
    disableSBSUpdates: true,
  });
  const inUse = Object.getOwnPropertyDescriptor(client, 'deviceId');
  Object.defineProperty(client, 'deviceId', { get: () => (inUse.get() === UNKNOWN_ID ? '' : inUse.get()) });
  return client;
}
