import { BusEvent } from './constants.js';
import { sdkSetInterval, sdkClearInterval } from './zone-free.js';

const LEVELS = 'ewidv';
const LEVEL_LETTER = { error: 'e', warn: 'w', info: 'i', debug: 'd', verbose: 'v' };
const BATCH_SIZE = 100;
const MIN_BATCH_SIZE = 10;
const MAX_LINES = 500;
const MAX_CHARS = 128 * 1024;
const MAX_LINE_LENGTH = 4096;
const FLUSH_INTERVAL_MS = 60000;

const MODULE_FEATURE = {
  ModuleEvents: 'events',
  ModuleSessions: 'sessions',
  ModuleCrash: 'crashes',
  ModuleRemoteConfig: 'remote-config',
  ModuleUserProfile: 'users',
  ModuleFeedback: 'feedback',
  ModuleRatings: 'star-rating',
  ModuleContent: 'content',
  ModuleLocation: 'location',
  ModuleAttribution: 'attribution',
  ModuleAPM: 'apm',
  ModulePush: 'push',
};

// The view-tracking tag is shared by several browser plugins with their own consent; their lines start with the plugin's name.
const VIEWS_MODULE_PREFIX_FEATURE = [
  ['collect_from_forms', 'users'], ['orientation', 'users'],
  ['trackClicks', 'clicks'], ['clicks', 'clicks'], ['trackLinks', 'clicks'], ['links', 'clicks'], ['heatmap', 'clicks'],
  ['trackScrolls', 'scrolls'], ['scrolls', 'scrolls'],
  ['trackForms', 'forms'], ['forms', 'forms'],
];

/**
 * The consent feature a log line is about, or null for a line of no feature.
 * @param {string|null} moduleTag
 * @param {string} message
 * @returns {string|null}
 */
function featureOfLine(moduleTag, message) {
  if (moduleTag === 'ModuleViews') {
    for (const [prefix, feature] of VIEWS_MODULE_PREFIX_FEATURE) {
      if (message.indexOf(prefix) === 0) return feature;
    }
    return 'views';
  }
  return MODULE_FEATURE[moduleTag] || null;
}

/**
 * Server-requested SDK log gathering (guide § Log Gathering). A live
 * behavior settings answer with `lg` = {e, i, l, b} starts it for gather ID
 * `i`: the SDK keeps a copy of its log lines of the levels in `l` and queues
 * them in batches of `b` lines (10 to 500, default 100) as
 * `sdk_logs={"i", "d": dropped, "l": [{t, l, m}]}`. Gathering works whatever
 * the logging settings are.
 *
 * Until the first live answer, lines of every level are kept provisionally
 * and adopted or dropped by it. A live answer without a usable `lg` stops
 * the gather and sends what is held once; a new gather ID drops the lines of
 * the previous one; a failed fetch leaves a running gather as it is. While
 * consent is required, a line about a feature waits for that consent, and a
 * line of no feature for both "events" and "users". A device ID change
 * without merge sends what is held under the previous ID and stops; a merge
 * keeps the gather. Lines written while an upload is built or sent are not
 * gathered.
 *
 * @param {{ bus: any, logger: any, hasConsent: (feature: string) => boolean,
 *           queueUpload: (fields: Record<string, any>, deviceId: string) => void,
 *           deviceId: () => string, uploadInFlight: () => boolean, decided: boolean }} deps
 *   `decided` is true when no behavior settings fetch will be made in this run
 */
export function createLogGathering(deps) {
  const { bus, logger, hasConsent, queueUpload, deviceId, uploadInFlight } = deps;
  let state = { enabled: false, decided: deps.decided === true, gatherId: null, levels: LEVELS, batchSize: BATCH_SIZE };
  let buffer = [];
  let bufferChars = 0;
  let held = [];
  let dropped = 0;
  let uploading = false;
  let paused = false;
  let flushTimer = null;

  const say = (message, level = 'debug') => {
    uploading = true;
    try { logger[level](message); } finally { uploading = false; }
  };

  const consentGiven = (feature) => (feature ? hasConsent(feature) : hasConsent('events') && hasConsent('users'));

  const clearBuffers = (reason) => {
    const count = buffer.length + held.length;
    buffer = [];
    bufferChars = 0;
    held = [];
    dropped = 0;
    if (count > 0) say(`logGathering, ${reason}; discarding [${count}] gathered lines`);
  };

  const stopTimer = () => {
    if (flushTimer !== null) { sdkClearInterval(flushTimer); flushTimer = null; }
  };

  const flush = (forDeviceId) => {
    if (!state.decided || !state.gatherId || buffer.length === 0) return;
    const batch = buffer.splice(0, state.batchSize);
    bufferChars = buffer.reduce((n, line) => n + line.m.length, 0);
    const count = dropped;
    dropped = 0;
    uploading = true;
    try {
      queueUpload({ sdk_logs: JSON.stringify({ i: state.gatherId, d: count, l: batch }) }, forDeviceId || deviceId());
      logger.debug(`logGathering, queued [${batch.length}] gathered lines, [${buffer.length}] still held, [${count}] dropped`);
    } finally {
      uploading = false;
    }
  };

  const flushAll = (forDeviceId) => {
    while (buffer.length) {
      const before = buffer.length;
      flush(forDeviceId);
      if (buffer.length >= before) break;
    }
  };

  const settle = () => {
    if (buffer.length > MAX_LINES) {
      const overflow = buffer.length - MAX_LINES;
      buffer.splice(0, overflow);
      dropped += overflow;
      bufferChars = buffer.reduce((n, line) => n + line.m.length, 0);
    }
    while (state.decided && state.enabled && buffer.length >= state.batchSize) {
      const before = buffer.length;
      flush();
      if (buffer.length >= before) break;
    }
  };

  const keep = (line) => {
    if (bufferChars + line.m.length > MAX_CHARS) {
      if (state.decided && state.enabled) {
        flushAll();
      } else {
        while (buffer.length && bufferChars + line.m.length > MAX_CHARS) {
          bufferChars -= buffer.shift().m.length;
          dropped++;
        }
      }
    }
    buffer.push(line);
    bufferChars += line.m.length;
    settle();
  };

  const releaseHeld = () => {
    if (!held.length) return;
    const released = [];
    held = held.filter((h) => {
      if (consentGiven(h.feature)) { released.push(h.line); return false; }
      return true;
    });
    if (!released.length) return;
    const merged = buffer.concat(released).sort((a, b) => a.t - b.t);
    buffer = [];
    bufferChars = 0;
    for (const line of merged) { buffer.push(line); bufferChars += line.m.length; }
    settle();
  };

  const startTimer = () => {
    if (flushTimer !== null) return;
    flushTimer = sdkSetInterval(() => flush(), FLUSH_INTERVAL_MS);
  };

  const apply = (lg) => {
    const previous = state;
    if (lg === undefined || lg === null) lg = { e: false };
    if (typeof lg !== 'object' || Array.isArray(lg)) {
      say('logGathering, ignoring a malformed log gathering configuration');
      lg = { e: false };
    }
    let enabled = lg.e === true;
    const gatherId = typeof lg.i === 'string' && lg.i.length > 0 ? lg.i : null;
    let levels = '';
    if (typeof lg.l === 'string') {
      for (const letter of lg.l) {
        if (LEVELS.indexOf(letter) !== -1 && levels.indexOf(letter) === -1) levels += letter;
      }
    }
    if (!levels) levels = LEVELS;
    let batchSize = BATCH_SIZE;
    if (Number.isInteger(lg.b) && lg.b >= MIN_BATCH_SIZE && lg.b <= MAX_LINES) {
      batchSize = lg.b;
    } else if (lg.b !== undefined) {
      say(`logGathering, the batch size must be a whole number from ${MIN_BATCH_SIZE} to ${MAX_LINES}; ${BATCH_SIZE} is used instead of:[${String(lg.b)}]`, 'warn');
      logger.code?.('w121');
    }
    if (enabled && !gatherId) {
      say('logGathering, gathering was turned on without a gather id; not gathering');
      enabled = false;
    }
    const idChanged = !!gatherId && gatherId !== previous.gatherId;
    state = { enabled, decided: true, gatherId: gatherId || previous.gatherId, levels, batchSize };
    if (!previous.decided) {
      if (enabled) {
        buffer = buffer.filter((line) => levels.indexOf(line.l) !== -1);
        bufferChars = buffer.reduce((n, line) => n + line.m.length, 0);
        held = held.filter((h) => levels.indexOf(h.line.l) !== -1);
      } else {
        clearBuffers('not gathered');
      }
    } else if (idChanged && previous.enabled) {
      clearBuffers('gathered for the previous gather id');
    }
    if (enabled) {
      startTimer();
      settle();
    } else {
      stopTimer();
      if (previous.enabled) {
        held = [];
        flushAll();
      }
    }
  };

  const stop = (reason) => {
    stopTimer();
    clearBuffers(reason);
    state = { enabled: false, decided: true, gatherId: null, levels: LEVELS, batchSize: BATCH_SIZE };
  };

  bus.on(BusEvent.SBS_ANSWER, ({ answer, deviceId: fetchedFor } = {}) => {
    if (paused) return;
    // the answer of a fetch made for the previous user says nothing about this one
    if (fetchedFor !== deviceId()) return;
    apply(answer ? answer.lg : undefined);
  });
  bus.on(BusEvent.SBS_FETCH_FAILED, () => {
    if (!state.decided) {
      state = { ...state, decided: true, enabled: false };
      clearBuffers('the behavior settings fetch failed');
    }
  });
  bus.on(BusEvent.CONSENT_CHANGED, () => releaseHeld());
  bus.on(BusEvent.DEVICE_ID_CHANGED, ({ before, merge } = {}) => {
    if (merge === true) return;
    if (state.enabled) {
      held = [];
      flushAll(before);
    }
    stop('the device ID changed without merge');
  });
  bus.on(BusEvent.HALT, () => { paused = true; stop('the SDK was halted'); });
  bus.on(BusEvent.DESTROY, () => { paused = true; stopTimer(); });

  return {
    /**
     * The gather in effect, for the test harness.
     * @returns {{ enabled: boolean, decided: boolean, gatherId: string|null, levels: string, batchSize: number }} a copy
     */
    state() { return { ...state }; },

    /**
     * The lines held for the next batch, oldest first, for the test harness.
     * @returns {Array<{ t: number, l: string, m: string }>} a copy
     */
    buffer() { return buffer.slice(); },

    /**
     * The lines dropped since the last batch, for the test harness.
     * @returns {number} the count
     */
    dropped() { return dropped; },

    /** Queue one batch of the held lines now, for the test harness. */
    flush() { flush(); },

    /**
     * Whether a line of this level would be gathered now, so that the logger
     * builds the line only when it is needed.
     * @param {string} level - error, warn, info, debug or verbose
     * @returns {boolean}
     */
    wants(level) {
      if (paused || uploading) return false;
      if (state.decided && !state.enabled) return false;
      const letter = LEVEL_LETTER[level];
      if (!letter) return false;
      return !state.decided || state.levels.indexOf(letter) !== -1;
    },

    /**
     * Keep a copy of one log line when it is gathered.
     * @param {string} level - error, warn, info, debug or verbose
     * @param {string} message - the message, which tells the feature of the line
     * @param {string|null} moduleTag
     * @param {string} [text] - the line as kept: the console line without its level prefix
     */
    record(level, message, moduleTag, text) {
      if (paused || uploading || typeof message !== 'string') return;
      if (state.decided && !state.enabled) return;
      const letter = LEVEL_LETTER[level];
      if (!letter) return;
      if (state.decided && state.levels.indexOf(letter) === -1) return;
      if (uploadInFlight()) return;
      const kept = typeof text === 'string' ? text : message;
      const line = { t: Date.now(), l: letter, m: kept.length > MAX_LINE_LENGTH ? kept.slice(0, MAX_LINE_LENGTH) : kept };
      const feature = featureOfLine(moduleTag, message);
      if (!consentGiven(feature)) {
        held.push({ line, feature });
        if (held.length > MAX_LINES) held.shift();
        return;
      }
      keep(line);
    },
  };
}
