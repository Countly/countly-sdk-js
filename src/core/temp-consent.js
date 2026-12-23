import { BusEvent, CONSENT_FEATURES } from './constants.js';

/** The features that work with answers of the server. They wait for the decision, as they have nothing to record before. */
const SERVER_FEATURES = ['remote-config', 'content', 'feedback', 'star-rating', 'push'];
const records = (feature) => SERVER_FEATURES.indexOf(feature) === -1;

/**
 * The temporary consent mode (guide § User Consent, config
 * `enableTempConsentMode`) around the consent manager of a client.
 *
 * While consent is required and the visitor has neither accepted nor refused,
 * the features that record work as with consent, and the client keeps what
 * they record in memory. Only a call for all features decides: accepting
 * stores and sends what was recorded, refusing deletes it. A device ID change
 * without merge brings another visitor, who has not decided yet.
 *
 * @param {{ consent: any, bus: any, logger?: any, decided?: boolean, remembers?: boolean,
 *   onUndecided: () => void, onAccepted: () => void,
 *   onRefused: (resetFeatures: () => void, nextVisitor: boolean) => void }} opts
 *   - decided: the init config gives the consent for all features
 *   - remembers: a call made while consent is not required counts once it is required
 *   - onUndecided: from now on keep in memory what is recorded
 *   - onRefused: delete what was recorded, and call `resetFeatures`, which makes the features forget what they hold
 * @returns {any} the consent manager for the client and its plugins, with `isUndecided`
 */
export function withTempConsent({ consent, bus, logger, decided = false, remembers = false, onUndecided, onAccepted, onRefused }) {
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  let undecided = consent.isRequired() && !decided;
  let resetting = false;
  /** @type {boolean | null} */
  let answerInAdvance = null;

  const resetFeatures = () => {
    resetting = true;
    try {
      if (consent.getConsent().length && consent.isRequired()) {
        consent.clearAllSilently('tempConsent');
        return;
      }
      const change = { before: consent.getRegistered().filter(records), after: [], silent: true, source: 'tempConsent' };
      bus.emit(BusEvent.CONSENT_WILL_CHANGE, change);
      bus.emit(BusEvent.CONSENT_CHANGED, change);
    } finally { resetting = false; }
  };

  const accept = () => {
    undecided = false;
    onAccepted();
    consent.giveConsent('all');
  };

  const refuse = () => {
    undecided = false;
    onRefused(resetFeatures, false);
  };

  /**
   * Whether a consent call names every feature.
   * @param {string | string[]} input
   * @returns {boolean}
   */
  const namesAll = (input) => {
    if (input === 'all') return true;
    const names = new Set();
    for (const name of Array.isArray(input) ? input : [input]) (groups.get(name) || [name]).forEach((feature) => names.add(feature));
    return CONSENT_FEATURES.every((feature) => names.has(feature));
  };

  const decide = (fn, input, given) => {
    if (!namesAll(input)) {
      logger?.warn?.(`${fn}, with enableTempConsentMode consent is given or removed for all features at once, with giveAllConsents or removeAllConsents; the call is ignored`);
      logger?.code?.('w402');
      return;
    }
    if (!consent.isRequired()) {
      if (remembers) answerInAdvance = given;
      consent[fn]('all');
    } else if (!undecided) consent[fn]('all');
    else if (given) accept();
    else refuse();
  };

  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ merge } = {}) => {
    if (merge !== false) return;
    answerInAdvance = null;
    if (!consent.isRequired()) return;
    if (undecided) onRefused(resetFeatures, true);
    else resetFeatures();
    undecided = true;
    onUndecided();
  });

  const api = {
    ...consent,

    /**
     * Whether a feature may work: with its consent, or before the decision
     * when it only records.
     * @param {string} feature - a feature or a group
     * @returns {boolean}
     */
    has(feature) {
      if (resetting) return false;
      return undecided ? (groups.get(feature) || [feature]).every(records) : consent.has(feature);
    },

    /** Whether the visitor still has to decide. */
    isUndecided: () => undecided,

    createFeatureGroup(name, features) {
      consent.createFeatureGroup(name, features);
      if (Array.isArray(features)) groups.set(name, features);
    },
    giveConsent: (input) => decide('giveConsent', input, true),
    removeConsent: (input) => decide('removeConsent', input, false),
    setConsent: (input, given) => decide(given === true ? 'giveConsent' : 'removeConsent', input, given === true),
    setConsentFeatureGroup: (name, given) => api.setConsent(name, given),

    /**
     * Turn the consent requirement on or off, as the server does with "cr".
     * @param {boolean} value
     */
    setRequired(value) {
      const want = value === true;
      if (want === consent.isRequired()) return;
      if (!want) {
        const waited = undecided;
        undecided = false;
        if (waited) onAccepted();
        consent.setRequired(false);
        return;
      }
      if (answerInAdvance === null && !decided) {
        undecided = true;
        consent.setRequired(true);
        onUndecided();
        return;
      }
      consent.setRequired(true);
      if (answerInAdvance !== false && !consent.getConsent().length) consent.giveConsent('all');
    },
  };
  return api;
}
