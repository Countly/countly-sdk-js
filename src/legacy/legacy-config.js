/**
 * Every `init()` option the legacy web SDK read through `getConfig(key)`. When
 * `init()` is called without an options object the legacy SDK fell back to
 * `Countly.<key>` for each of these, which is how the classic async snippet
 * configures the SDK; the shim reproduces that fallback from this list.
 */
export const LEGACY_CONFIG_KEYS = /* @__PURE__ */ Object.freeze([
  'app_key', 'url', 'device_id', 'app_version', 'debug', 'log_listener',
  'require_consent', 'consents', 'give_all_consents', 'enable_temp_consent_mode', 'max_events', 'queue_size', 'interval', 'force_post',
  'sdk_name', 'sdk_version', 'metrics', 'headers', 'storage', 'namespace',
  'behavior_settings', 'disable_sdk_behavior_settings_updates', 'disable_backoff_mechanism', 'disable_health_check', 'enable_request_compression', 'disable_auto_content_triggers',
  'enable_orientation_tracking', 'enable_automatic_view_tracking', 'automatic_view_tracking_mode', 'automatic_view_tracking_exclusions',
  'heatmap_whitelist', 'content_whitelist', 'content_zone_timer_interval',
  'content_theme', 'global_content_segmentation', 'global_content_callback', 'content_url_handler', 'allowed_link_schemes',
  'content_reload_on_stall', 'content_reload_on_stall_timeout', 'content_disable_rotation', 'disable_web_view',
  'push_vapid_public_key', 'push_service_worker_path', 'push_service_worker_scope', 'push_service_worker_registration',
  'push_auto_register', 'push_subscribe_timeout', 'push_notification_listener',
  'onload', 'crash_filter_callback', 'remote_config', 'use_explicit_rc_api', 'rc_automatic_optin_for_ab',
  'max_key_length', 'max_value_size', 'max_segmentation_values', 'max_breadcrumb_count',
  'max_stack_trace_lines_per_thread', 'max_stack_trace_line_length',
  'test_mode', 'test_mode_eq', 'test_mode_time', 'offline_mode', 'fake_request_handler',
  'session_update', 'use_session_cookie', 'session_cookie_timeout', 'inactivity_time', 'fail_timeout',
  'clear_stored_id', 'ignore_bots', 'ignore_visitor', 'ignore_prefetch', 'ignore_referrers', 'track_domains', 'track_form_values',
  'country_code', 'city', 'ip_address', 'location', 'disable_location', 'salt', 'utm',
  'user_properties', 'max_value_size_picture', 'manual_session_control', 'request_drop_age_hours', 'request_timeout_duration',
  'serialize', 'deserialize', 'getSearchQuery', 'getViewName', 'getViewUrl',
]);

/** Overridable hook functions the legacy SDK exposed on `Countly` and read at init. */
export const LEGACY_HOOK_NAMES = /* @__PURE__ */ Object.freeze(['getViewName', 'getViewUrl', 'getSearchQuery', 'serialize', 'deserialize']);

const inBrowser = () => typeof window !== 'undefined' && !!window.location;

/**
 * Legacy `Countly.getViewName`: the page path, or `web_worker` off the main thread.
 * @returns {string}
 */
export function defaultGetViewName() {
  return inBrowser() ? window.location.pathname : 'web_worker';
}

/**
 * Legacy `Countly.getViewUrl`: the page path, or `web_worker` off the main thread.
 * @returns {string}
 */
export function defaultGetViewUrl() {
  return inBrowser() ? window.location.pathname : 'web_worker';
}

/**
 * Legacy `Countly.getSearchQuery`: the page query string, undefined off the main thread.
 * @returns {string|undefined}
 */
export function defaultGetSearchQuery() {
  return inBrowser() ? window.location.search : undefined;
}

/**
 * Legacy `Countly.serialize`: JSON-encode object values, pass scalars through.
 * @param {*} value
 * @returns {*}
 */
export function defaultSerialize(value) {
  try {
    if (typeof value === 'object') value = JSON.stringify(value);
  } catch { /* silent fail (legacy parity) */ }
  return value;
}

/**
 * Legacy `Countly.deserialize`: try `JSON.parse`, fall back to the raw value.
 * Empty string is returned as-is (parsing it would throw).
 * @param {*} data
 * @returns {*}
 */
export function defaultDeserialize(data) {
  if (data === '') return data;
  try { data = JSON.parse(data); } catch { /* silent fail (legacy parity) */ }
  return data;
}

export const LEGACY_HOOK_DEFAULTS = /* @__PURE__ */ Object.freeze({
  getViewName: defaultGetViewName,
  getViewUrl: defaultGetViewUrl,
  getSearchQuery: defaultGetSearchQuery,
  serialize: defaultSerialize,
  deserialize: defaultDeserialize,
});

const FUNCTION_VALUED_KEYS = new Set([...LEGACY_HOOK_NAMES, 'crash_filter_callback', 'remote_config', 'fake_request_handler', 'push_notification_listener', 'log_listener', 'content_url_handler', 'global_content_callback']);

/**
 * Pick the legacy option keys that are set on a snippet-style global object.
 * A function is only taken for the keys that are functions by nature, so the
 * method delegates the shim installs on the same object (`sdk_name()`,
 * `sdk_version()`) are never mistaken for settings.
 * @param {object} source - the `Countly` global (or any object carrying legacy keys)
 * @returns {Record<string, any>}
 */
export function readGlobalConfig(source) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of LEGACY_CONFIG_KEYS) {
    const value = source[key];
    if (value === undefined) continue;
    if (typeof value === 'function' && !FUNCTION_VALUED_KEYS.has(key)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * True when the caller supplied its own storage codec (both directions) rather
 * than the legacy defaults, i.e. persisted values must pass through it.
 * @param {Function} [serialize]
 * @param {Function} [deserialize]
 * @returns {boolean}
 */
export function isCustomCodec(serialize, deserialize) {
  return typeof serialize === 'function' && typeof deserialize === 'function'
    && (serialize !== defaultSerialize || deserialize !== defaultDeserialize);
}

/**
 * Wrap a storage adapter so every value passes through a custom legacy codec:
 * `serialize` on write, `deserialize` on read. A decoded value is normalised
 * back to the string form the core persists, whatever the codec returns.
 * @param {import('../core/types.js').Storage} inner
 * @param {{ serialize: Function, deserialize: Function }} codec
 * @returns {import('../core/types.js').Storage}
 */
export function createCodecStorage(inner, codec) {
  return {
    ...inner,
    async get(key) {
      const raw = await inner.get(key);
      if (raw === null || raw === undefined) return raw;
      const value = codec.deserialize(raw);
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    async set(key, value) {
      return inner.set(key, codec.serialize(value));
    },
  };
}
