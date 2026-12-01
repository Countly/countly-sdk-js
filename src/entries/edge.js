import { createClient as createCore } from '../core/client.js';
import { edgeTransport, edgeStorage } from '../adapters/edge/index.js';

/**
 * Create an edge-runtime client. A missing config gives a client that did not
 * start, as for any invalid config.
 * @param {Record<string, any>} config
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
