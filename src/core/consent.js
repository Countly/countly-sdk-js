import { BusEvent, CONSENT_FEATURES } from './constants.js';

/**
 * Consent state of one client (guide § User Consent). Nothing is persisted:
 * the app gives consent again at every init.
 *
 * While consent is not required every feature may work and consent calls are
 * ignored, so consent given then is not remembered. Each change is announced
 * with BusEvent.CONSENT_CHANGED `{ before, after, silent, source }`; a silent
 * change (device ID change without merge, offline mode) lets the features
 * reset their own state without sending anything.
 *
 * With `webSdkRules`, as in the drop-in build, two rules are those of the web
 * SDK. Consent given while it is not required is remembered, for a server that
 * starts to require it later. And the metrics consent follows the sessions
 * consent until the app names "metrics" itself, in a call, an init option or a
 * group: the device metrics went with the sessions consent before they had one
 * of their own, and a site that lists its features does not know the new name.
 * A call with every feature, as one with `Countly.features`, does not count as
 * one that names it.
 *
 * @param {{ bus: any, requireConsent?: boolean, webSdkRules?: boolean, logger?: any }} cfg
 */
export function createConsentManager(cfg) {
  const { bus, logger } = cfg;
  const registered = new Set(CONSENT_FEATURES);
  let required = cfg.requireConsent === true;
  let granted = new Set();
  const remembers = cfg.webSdkRules === true;
  let metricsFollowSessions = cfg.webSdkRules === true;

  /**
   * The features of a call, with "metrics" next to "sessions" while it
   * follows them.
   * @param {string[]} names
   * @returns {string[]}
   */
  const withMetrics = (names) => {
    if (names.includes('metrics') && !CONSENT_FEATURES.every((f) => names.includes(f))) metricsFollowSessions = false;
    return metricsFollowSessions && names.includes('sessions') ? [...new Set([...names, 'metrics'])] : names;
  };

  const current = () => (required ? [...granted] : [...registered]);

  /**
   * Announce a planned change before it takes effect (two-phase consent
   * notification); nothing is announced when nothing changes.
   * @param {string[]} after - the features that will have consent
   * @param {Record<string, any>} [extra]
   */
  const announce = (after, extra = {}) => {
    const before = current();
    const afterSet = new Set(after);
    const same = before.length === after.length && before.every((x) => afterSet.has(x));
    if (!same) bus.emit(BusEvent.CONSENT_WILL_CHANGE, { before, after, silent: false, ...extra });
  };

  const emitIfChanged = (before, after, extra = {}) => {
    const afterSet = new Set(after);
    const same = before.length === after.length && before.every((x) => afterSet.has(x));
    if (!same) bus.emit(BusEvent.CONSENT_CHANGED, { before, after, silent: false, ...extra });
  };

  /**
   * Make a list of features the ones that have consent, and announce the
   * change while consent is required.
   * @param {string[]} after
   */
  const change = (after) => {
    if (!required) {
      granted = new Set(after);
      return;
    }
    announce(after);
    const before = [...granted];
    granted = new Set(after);
    emitIfChanged(before, after);
  };

  /** @type {Map<string, string[]>} */
  const groups = new Map();

  /**
   * The known feature names of an input ('all', one name or a list, feature
   * groups expanded). Unknown names are dropped with a warning; an input that
   * names no feature gives null, with a warning.
   * @param {string} fn
   * @param {string | string[]} input
   * @returns {string[] | null}
   */
  const known = (fn, input) => {
    const list = input === 'all' ? [...registered] : (Array.isArray(input) ? input : (input === undefined || input === null ? [] : [input]));
    if (!list.length) {
      logger?.warn?.(`${fn}, the call names no feature; ignored`);
      logger?.code?.('w402');
      return null;
    }
    const out = [];
    for (const name of list) {
      if (groups.has(name)) out.push(...groups.get(name));
      else if (registered.has(name)) out.push(name);
      else {
        logger?.warn?.(`${fn}, unknown feature:[${name}]; ignored`);
        logger?.code?.('w402');
      }
    }
    return [...new Set(out)];
  };

  const api = {
    register(extraFeatures) { for (const f of extraFeatures) registered.add(f); },
    /**
     * Whether a feature, or every feature of a group, has consent. Always
     * true while consent is not required.
     * @param {string} feature
     * @returns {boolean}
     */
    has(feature) {
      if (!required) return true;
      if (groups.has(feature)) return groups.get(feature).every((f) => granted.has(f));
      return granted.has(feature);
    },
    getConsent() { return current(); },
    getRegistered() { return [...registered]; },

    /**
     * Keep a named group of features, so that consent can be given or
     * removed for all of them at once. An existing feature name can't be a
     * group name; unknown features are left out with a warning.
     * @param {string} name
     * @param {string[]} features
     */
    createFeatureGroup(name, features) {
      logger?.info?.(`createFeatureGroup, creating the feature group:[${name}]`);
      if (typeof name !== 'string' || !name.length || registered.has(name)) {
        logger?.warn?.(`createFeatureGroup, the group name must be a non-empty string that is not a feature name; ignored:[${name}]`);
        logger?.code?.('w700');
        return;
      }
      const names = known('createFeatureGroup', features);
      if (!names || !names.length) return;
      groups.set(name, names);
      if (!metricsFollowSessions || !names.includes('metrics')) return;
      metricsFollowSessions = false;
      if (granted.has('metrics')) change([...granted].filter((f) => f !== 'metrics'));
    },

    /**
     * Give consent for features. Ignored with a log while consent is not
     * required.
     * @param {string | string[]} input - a feature name, a group, a list, or 'all'
     */
    giveConsent(input) {
      if (!required && !remembers) {
        logger?.info?.('giveConsent, consent is not required; call ignored');
        return;
      }
      const names = known('giveConsent', input);
      if (!names) return;
      logger?.info?.(`giveConsent, adding consent for:[${names.join(', ')}]`);
      change([...new Set([...granted, ...withMetrics(names)])]);
    },

    /**
     * Remove consent for features. Ignored with a log while consent is not
     * required.
     * @param {string | string[]} input - a feature name, a list, or 'all'
     */
    removeConsent(input) {
      if (!required && !remembers) {
        logger?.info?.('removeConsent, consent is not required; call ignored');
        return;
      }
      const given = known('removeConsent', input);
      if (!given) return;
      logger?.info?.(`removeConsent, removing consent for:[${given.join(', ')}]`);
      const names = withMetrics(given);
      change([...granted].filter((f) => !names.includes(f)));
    },

    /**
     * Turn the consent requirement on or off (developer config, or the
     * server's "cr"). Turning it on acts like removing consent for every
     * feature; lifting it acts like giving consent for every feature.
     * @param {boolean} value
     */
    setRequired(value) {
      const want = value === true;
      if (want === required) return;
      const kept = remembers ? granted : new Set();
      announce(want ? [...kept] : [...registered], { source: 'requirement' });
      const before = current();
      required = want;
      granted = kept;
      emitIfChanged(before, current(), { source: 'requirement' });
    },

    isRequired() { return required; },
    /** Whether the visitor still has to decide, which only the temporary consent mode knows. */
    isUndecided() { return false; },

    /**
     * Remove every consent without notifying the server, for a device ID
     * change without merge or for entering offline mode.
     * @param {string} [source]
     */
    clearAllSilently(source) {
      if (!required) return;
      announce([], { silent: true, source });
      const before = [...granted];
      granted = new Set();
      emitIfChanged(before, [], { silent: true, source });
    },

    /**
     * Consent state is session-only (the granted set is rebuilt from
     * config at every init and never persisted). Nothing to rehydrate; retained
     * as a no-op so the client's ready-chain Promise.all contract stays stable.
     */
    async rehydrate() {},

    /**
     * Give or remove consent for features or groups.
     * @param {string | string[]} input
     * @param {boolean} given
     */
    setConsent(input, given) {
      if (given === true) api.giveConsent(input);
      else api.removeConsent(input);
    },

    /**
     * Give or remove consent for every feature of a group.
     * @param {string} name
     * @param {boolean} given
     */
    setConsentFeatureGroup(name, given) {
      if (!groups.has(name)) {
        logger?.warn?.(`setConsentFeatureGroup, there is no feature group:[${name}]; ignored`);
        logger?.code?.('w402');
        return;
      }
      api.setConsent(name, given);
    },

    /** Forget every given consent without announcing it (halt). */
    reset() { granted = new Set(); },

    /** Log whether consent is required and the consent state of every feature. */
    checkAllConsents() {
      const states = [...registered].map((f) => `${f}:[${!required || granted.has(f)}]`).join(', ');
      logger?.info?.(`checkAllConsents, consent required:[${required}], ${states}`);
    },
  };
  return api;
}
