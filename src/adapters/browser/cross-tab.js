import { BusEvent } from '../../core/constants.js';
import { sdkAddListener, sdkRemoveListener } from '../../core/zone-free.js';

/**
 * The localStorage key under which a client stores its device ID, with the
 * namespace prefix the storage adds.
 * @param {string} appKey
 * @param {string} [namespace]
 * @returns {string}
 */
export const deviceIdStorageKey = (appKey, namespace) =>
  `${typeof namespace === 'string' && namespace ? `${namespace}:` : ''}countly:${appKey}:deviceId`;

/**
 * The stored device ID state a storage event carries, or null when the
 * event is not a usable stored ID.
 * @param {string|null} newValue
 * @returns {{ id: string, type?: string } | null}
 */
export const parseStoredDeviceId = (newValue) => {
  if (typeof newValue !== 'string' || !newValue.length) return null;
  let parsed;
  try { parsed = JSON.parse(newValue); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || !parsed.id.length) return null;
  return { id: parsed.id, type: typeof parsed.type === 'string' ? parsed.type : undefined };
};

/**
 * Let a client follow the device ID that another tab of the site stores,
 * so that a change of the device ID in one tab reaches the open tabs without
 * a reload. The ID is taken over as it is, without the side effects of a
 * device ID change, because the tab that changed it already did them. Stops
 * when the client is destroyed or halted.
 * @param {object} client - a browser client
 * @param {{ appKey: string, namespace?: string }} identity
 * @returns {() => void} stops following
 */
export function followDeviceIdAcrossTabs(client, { appKey, namespace }) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const key = deviceIdStorageKey(appKey, namespace);
  const onStorage = (event) => {
    if (!event || event.key !== key) return;
    const stored = parseStoredDeviceId(event.newValue);
    if (!stored || stored.id === client.deviceId) return;
    client._overrideDeviceId?.(stored.id, stored.type);
  };
  sdkAddListener(window, 'storage', onStorage);
  const stop = () => sdkRemoveListener(window, 'storage', onStorage);
  client.on?.(BusEvent.DESTROY, stop);
  client.on?.(BusEvent.HALT, stop);
  return stop;
}
