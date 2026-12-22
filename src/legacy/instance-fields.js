/**
 * The settings that a classic instance keeps as data fields, each with the
 * value it has when the site does not give it.
 */
const SETTING_FIELDS = /* @__PURE__ */ Object.freeze({
  app_version: '0.0', country_code: null, city: null, ip_address: null, namespace: '', storage: 'default', debug: false,
  test_mode: false, test_mode_eq: false, force_post: true, ignore_bots: true, ignore_prefetch: true,
});

/** Every data field of a classic instance that sites and page plugins read. */
const INSTANCE_FIELDS = /* @__PURE__ */ Object.freeze(['app_key', 'url', 'device_id', 'remote_config', ...Object.keys(SETTING_FIELDS)]);

/**
 * Give an instance the data fields of the classic SDK. The app key, the server
 * URL and the device ID are the ones in use; assigning to them changes
 * nothing, as the calls of the SDK change them.
 * @param {Record<string, any>} facade - the instance
 * @param {any} client - its core client
 * @param {Record<string, any>} [settings] - the init options
 */
export function addInstanceFields(facade, client, settings = {}) {
  const inUse = { app_key: () => client.appKey, url: () => client.config?.url, device_id: () => client.deviceId };
  for (const name of Object.keys(inUse)) {
    Object.defineProperty(facade, name, { enumerable: true, configurable: true, get: inUse[name], set() { /* only calls change it */ } });
  }
  for (const name of Object.keys(SETTING_FIELDS)) {
    facade[name] = settings[name] === undefined ? SETTING_FIELDS[name] : settings[name];
  }
}

/**
 * Show the data fields of the default instance on the global object, where
 * the classic SDK copied them, for example `Countly.device_id` for a link to
 * another domain. What the page assigns there itself is kept, because the
 * async snippet gives the settings of an init that way.
 * @param {Record<string, any>} Countly - the global object
 * @param {() => any} defaultInstance - the default instance, null while none runs
 * @returns {() => void} to call once a new default instance has read its settings: the fields show that instance from
 *   then on, also those the page assigned before
 */
export function addGlobalFields(Countly, defaultInstance) {
  const assigned = new Set();
  for (const name of INSTANCE_FIELDS) {
    let given = Countly[name];
    if (given !== undefined) assigned.add(name);
    Object.defineProperty(Countly, name, {
      enumerable: true,
      configurable: true,
      get() {
        const instance = assigned.has(name) ? null : defaultInstance();
        return instance ? instance[name] : given;
      },
      set(value) {
        given = value;
        assigned.add(name);
      },
    });
  }
  return () => assigned.clear();
}
