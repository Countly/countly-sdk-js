import { createClient as createCore } from '../core/client.js';
import { edgeTransport, edgeStorage } from '../adapters/edge/index.js';

/** @typedef {import('./client-types.js').CountlyConfig} CountlyConfig */
/**
 * @template [Plugins=unknown]
 * @typedef {import('./client-types.js').CountlyClient<Plugins>} CountlyClient
 */

/**
 * Create an edge-runtime client. A missing config gives a client that did not
 * start, as for any invalid config.
 * @param {import('./client-types.js').CountlyConfig} config
 * @returns {import('./client-types.js').CountlyClient}
 */
export function createClient(config) {
  if (!config || typeof config !== 'object') config = {};
  return createCore({
    transport: config.transport ?? edgeTransport({ headers: config.headers }),
    storage:   config.storage   ?? edgeStorage(),
    ...config,
  });
}

// Minimal edge plugin set — no DOM, no fs-heavy features by default.
export { events }       from '../plugins/events/index.js';
export { users }        from '../plugins/users/index.js';
export { crashes }      from '../plugins/crashes/index.js';
export { remoteConfig } from '../plugins/remote-config/index.js';
export { abTesting }    from '../plugins/ab-testing/index.js';
export { attribution }  from '../plugins/attribution/index.js';
export { location }     from '../plugins/location/index.js';
export { bulk }         from '../plugins/bulk/index.js';
export { metrics }      from '../plugins/metrics/index.js';
export { BusEvent, ClientEvent, DeviceIdType, LogLevel, ConsentFeature } from '../core/constants.js';
