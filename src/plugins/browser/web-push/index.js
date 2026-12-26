import { BusEvent, DEVICE_ID_TYPE_TO_NUMERIC, TEMPORARY_ID_VALUE } from '../../../core/constants.js';
import { sdkSetTimeout, sdkClearTimeout, sdkAddListener, sdkRemoveListener } from '../../../core/zone-free.js';

const MAX_SEEN_ACTION_IDS = 20;
const MAX_MERGED_DEVICE_IDS = 20;
const SUBSCRIBE_TIMEOUT_MS = 30000;
const VAPID_KEY_LENGTH = 65;
const VAPID_KEY_PREFIX = 4;
const TOKEN_PROVIDER = 'WEB';
const BLACKLISTED_TOKEN = 'BLACKLISTED';
const DEFAULT_SCOPE_FOLDER = 'countly-push/';
const DEFAULT_WORKER_PATH = '/countly_sw.js';
const WORKER_VERSION = '__SDK_VERSION__';

const MSG = /* @__PURE__ */ Object.freeze({
  ACTION: 'countly_push_action',
  SUBSCRIPTION_CHANGE: 'countly_push_subscription_change',
  READY: 'countly_push_ready',
  ACK: 'countly_push_ack',
  RECEIVED: 'countly_push_received',
  CLOSED: 'countly_push_closed',
  LOG: 'countly_push_log',
  CONFIG: 'countly_push_config',
  WORKER_VERSION: 'countly_push_worker_version',
});

const RECORD_NAMES = ['endpoint', 'vapidKey', 'scope', 'optOut', 'mergedIds', 'sessionToken', 'tokenOwner'];

/**
 * Decode a base64-url string into bytes, or null when it is not one.
 * @param {string} value
 * @returns {Uint8Array|null}
 */
function base64UrlToBytes(value) {
  const trimmed = String(value).trim();
  if (/\s/.test(trimmed)) return null;
  const padding = '===='.slice(0, (4 - (trimmed.length % 4)) % 4);
  try {
    const binary = atob((trimmed + padding).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Web push (guide § Push Notifications, Browser SDKs) through the SDK's
 * service worker `countly_sw.js`, which the site serves (default
 * `/countly_sw.js`). The worker is registered under the folder
 * `countly-push/` next to its file, or `pushServiceWorkerScope`, or the
 * site's own registration (`pushServiceWorkerRegistration`) that imports it.
 *
 * `enable()` asks for permission (from a user gesture), subscribes with the
 * VAPID key (`pushVapidPublicKey`) and sends the subscription as the token
 * (`web_token`, `token_provider=WEB`). On later pages, when permission is
 * already granted, the subscription is registered silently
 * (`pushAutoRegister`, default true), once per session with automatic
 * sessions, once per page otherwise. `disable()` unsubscribes, clears the
 * token with `BLACKLISTED` and remembers the opt-out until `enable()`.
 * Withdrawing the "push" consent does the same without the opt-out, and
 * opting out unsubscribes too.
 *
 * Taps reach the page from the worker: the page records them as
 * `[CLY]_push_action` events and sends them at once, tells the listener
 * (`pushNotificationListener`) about received, clicked and closed
 * notifications, and acknowledges each tap so the worker records it only
 * once. While no page is open the worker records taps itself with the
 * details the page hands it.
 *
 * @param {{ vapidPublicKey?: string, serviceWorkerPath?: string, serviceWorkerScope?: string,
 *           serviceWorkerRegistration?: any, autoRegister?: boolean, subscribeTimeout?: number,
 *           listener?: Function }} [opts] - override the push config keys
 */
export function webPush(opts = {}) {
  return {
    name: /** @type {const} */ ('web-push'),
    consentFeatures: ['push'],
    install(client, ctx) {
      const cfg = () => client.config;
      const vapidKey = () => opts.vapidPublicKey ?? cfg().pushVapidPublicKey;
      const workerPath = () => opts.serviceWorkerPath ?? cfg().pushServiceWorkerPath ?? DEFAULT_WORKER_PATH;
      const configuredScope = () => opts.serviceWorkerScope ?? cfg().pushServiceWorkerScope;
      const autoRegisterOn = () => (opts.autoRegister ?? cfg().pushAutoRegister) !== false;
      const subscribeTimeout = () => {
        const ms = opts.subscribeTimeout ?? cfg().pushSubscribeTimeout;
        return typeof ms === 'number' && ms > 0 ? ms : SUBSCRIBE_TIMEOUT_MS;
      };
      const debugOn = () => cfg().enableConsoleLogging === true;
      const persistOff = () => cfg().storageMode === 'none';

      let configuredRegistration = opts.serviceWorkerRegistration ?? cfg().pushServiceWorkerRegistration ?? null;
      let suppliedRegistration = null;
      let registrationInUse = null;
      let listener = typeof (opts.listener ?? cfg().pushNotificationListener) === 'function' ? (opts.listener ?? cfg().pushNotificationListener) : null;
      let enableInFlight = null;
      let consentWithdrawals = 0;
      let seenActionIds = [];
      let listeningSince = Date.now();
      let lastToken = null;
      let messageHandler = null;
      let halted = false;
      let recordsLoaded = false;
      let hadPushConsent = ctx.consent.has('push');
      let identity = { id: client.deviceId, type: client.deviceIdType };
      const versionsWarned = [];

      const recordKey = (name) => `countly:${client.storageAppKey ?? cfg().appKey}:push:${name}`;
      const canReadNow = typeof ctx.storage.getSync === 'function';
      const inMemory = {};
      const notStored = new Set();
      /**
       * The stored record, read at every use where the storage can do that:
       * another tab can have turned web push off since, or someone else can
       * have signed in there. A record that could not be stored stays in memory.
       * @param {string} name
       * @returns {any} undefined when there is none
       */
      const readRecord = (name) => {
        if (!canReadNow || !recordsLoaded || notStored.has(name)) return inMemory[name];
        try {
          const raw = ctx.storage.getSync(recordKey(name));
          return raw === null || raw === undefined ? undefined : JSON.parse(raw);
        } catch { return undefined; }
      };
      const records = {};
      for (const name of RECORD_NAMES) Object.defineProperty(records, name, { get: () => readRecord(name) });
      const setRecord = (name, value) => {
        const text = JSON.stringify(value);
        inMemory[name] = value;
        notStored.delete(name);
        const written = Promise.resolve(ctx.storage.set(recordKey(name), text)).catch(() => { notStored.add(name); });
        if (!canReadNow) return written;
        try { if (ctx.storage.getSync(recordKey(name)) !== text) notStored.add(name); } catch { notStored.add(name); }
        return written;
      };
      const removeRecord = (name) => {
        delete inMemory[name];
        notStored.delete(name);
        Promise.resolve(ctx.storage.remove(recordKey(name))).catch(() => { /* best-effort */ });
      };
      const loadRecords = async () => {
        for (const name of RECORD_NAMES) {
          try {
            const raw = await ctx.storage.get(recordKey(name));
            if (raw !== null && raw !== undefined) inMemory[name] = JSON.parse(raw);
          } catch { /* a broken record is treated as absent */ }
        }
      };

      const isSupported = (needsSubscribe) => {
        if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
        try {
          // in a sandboxed iframe the property exists, but reading it throws
          if (!navigator.serviceWorker) return false;
        } catch {
          return false;
        }
        if (!needsSubscribe) return true;
        return 'PushManager' in window && typeof Notification !== 'undefined';
      };
      const isConfigured = () => !!(vapidKey() || records.endpoint);
      const offline = () => client.config.offlineMode === true || client.deviceId === TEMPORARY_ID_VALUE;
      const numericType = (type) => DEVICE_ID_TYPE_TO_NUMERIC[type];

      const resolveUrl = (value) => {
        try { return new URL(value, location.href).href; } catch { return value; }
      };
      const stripQuery = (value) => String(value || '').split(/[?#]/)[0];
      const defaultScope = (swPath) => {
        try { return new URL(DEFAULT_SCOPE_FOLDER, new URL(swPath, location.href)).href; } catch { return DEFAULT_SCOPE_FOLDER; }
      };
      const scopeFor = (callOpts) => {
        const o = callOpts || {};
        return o.push_service_worker_scope || records.scope || configuredScope() || defaultScope(o.push_service_worker_path || workerPath());
      };
      const ownScope = () => {
        const registration = registrationInUse || configuredRegistration;
        return resolveUrl((registration && registration.scope) || scopeFor());
      };
      const errorText = (err) => (err && err.message ? (err.name ? `${err.name}: ${err.message}` : String(err.message)) : String(err));

      const queueRequest = (fields, who) => {
        if (ctx.tracking.isOptedOut() || ctx.tracking.blocked() || ctx.behaviorSettings.get('tracking') === false) return false;
        const forWhom = who || { id: client.deviceId, type: client.deviceIdType };
        const payload = { ...fields };
        const t = typeof forWhom.type === 'number' ? forWhom.type : numericType(forWhom.type);
        if (t !== undefined) payload.t = t;
        ctx.queue.push(ctx.request.build(payload, { deviceId: () => forWhom.id, serverLimits: () => ({}) }));
        return true;
      };

      const reportingConfig = () => {
        if (ctx.tracking.isOptedOut() || ctx.tracking.blocked() || offline() || ctx.behaviorSettings.get('tracking') === false
            || ctx.behaviorSettings.get('networking') === false || !ctx.consent.has('push') || !cfg().appKey || !client.deviceId) {
          return null;
        }
        const config = {
          url: `${cfg().url}/i`,
          app_key: cfg().appKey,
          device_id: client.deviceId,
          t: numericType(client.deviceIdType),
          sdk_name: cfg().sdkName,
          sdk_version: cfg().sdkVersion,
          av: cfg().appVersion,
        };
        if (cfg().salt) config.salt = cfg().salt;
        const key = records.endpoint && records.vapidKey;
        if (key) config.vapid_key = key;
        return config;
      };

      const clickOwner = () => {
        if (ctx.tracking.isOptedOut()) return null;
        if (ctx.tracking.blocked()) return undefined;
        if (!client.deviceId) return undefined;
        return { device_id: client.deviceId, t: numericType(client.deviceIdType) };
      };

      const detailsMessage = (message) => {
        if (persistOff()) message.persist = false;
        return message;
      };

      const postToWorker = (message, worker) => {
        if (!isSupported(false)) return;
        try {
          if (message.type === MSG.READY || message.type === MSG.CONFIG) message.scope = ownScope();
          const registration = registrationInUse || configuredRegistration;
          const candidates = [worker, registration && registration.active, navigator.serviceWorker.controller];
          for (const candidate of candidates) {
            if (candidate && typeof candidate.postMessage === 'function') {
              candidate.postMessage(message);
              return;
            }
          }
        } catch (e) {
          ctx.logger.error(`postToPushWorker, could not post [${message.type}] to the service worker: ${e}`);
        }
      };

      const syncWorkerConfig = (wasInUse) => {
        if (isConfigured()) {
          postToWorker(detailsMessage({ type: MSG.CONFIG, config: reportingConfig(), owner: clickOwner() }));
        } else if (wasInUse === true) {
          postToWorker(detailsMessage({ type: MSG.CONFIG, config: null, owner: clickOwner() }));
        }
      };

      const drainPendingActions = () => {
        if (!isConfigured()) return;
        postToWorker(detailsMessage({ type: MSG.READY, debug: debugOn(), config: reportingConfig(), owner: clickOwner() }));
      };

      const registrationAt = (scope) => Promise.resolve()
        .then(() => navigator.serviceWorker.getRegistration(scope))
        .then((registration) => (registration && resolveUrl(registration.scope) === resolveUrl(scope) ? registration : null));

      const lookUpRegistration = () => {
        if (registrationInUse) return Promise.resolve(registrationInUse);
        if (configuredRegistration) {
          const supplied = configuredRegistration;
          return Promise.resolve(supplied).then((registration) => {
            if (configuredRegistration === supplied) configuredRegistration = registration;
            if (registration && !registrationInUse) registrationInUse = registration;
            return registrationInUse || null;
          });
        }
        return registrationAt(scopeFor()).then((registration) => {
          if (registration && !registrationInUse) registrationInUse = registration;
          return registrationInUse || null;
        });
      };

      const findRegistration = () => lookUpRegistration().then(() => {}, (e) => {
        ctx.logger.debug(`findPushRegistration, could not look up the service worker registration: ${e}`);
      });

      const announce = () => {
        try {
          findRegistration().then(drainPendingActions);
          sdkAddListener(navigator.serviceWorker, 'controllerchange', drainPendingActions);
        } catch (e) {
          ctx.logger.error(`announceToPushWorker, could not start the handshake with the service worker: ${e}`);
        }
      };

      const subscriptionUsesKey = (subscription, keyBytes, savedKey, key) => {
        const reported = subscription.options && subscription.options.applicationServerKey;
        if (!reported) return !savedKey || savedKey === key;
        const reportedBytes = new Uint8Array(reported);
        if (reportedBytes.length !== keyBytes.length) return false;
        for (let i = 0; i < reportedBytes.length; i++) {
          if (reportedBytes[i] !== keyBytes[i]) return false;
        }
        return true;
      };

      const isPrivateRegistration = (registration, swPath) => {
        if (!registration || registration === configuredRegistration || registration === suppliedRegistration) return false;
        const worker = registration.active || registration.waiting || registration.installing;
        return !!worker && resolveUrl(registration.scope) === defaultScope(swPath) && stripQuery(worker.scriptURL) === stripQuery(resolveUrl(swPath));
      };

      const isCountlySubscription = (subscription, privateRegistration) => {
        if (subscription.endpoint && subscription.endpoint === records.endpoint) return true;
        if (subscription.options && subscription.options.applicationServerKey) {
          for (const key of [records.vapidKey, vapidKey()]) {
            const bytes = key ? base64UrlToBytes(key) : null;
            if (bytes && subscriptionUsesKey(subscription, bytes, null, key)) return true;
          }
        }
        return privateRegistration === true && !records.endpoint;
      };

      const autoSession = () => client.sessions?.isAutomatic?.() === true;
      const tokenAlreadySent = (token, endpoint) => {
        if (autoSession()) {
          const sent = records.sessionToken;
          return !!sent && sent.endpoint === endpoint && sent.deviceId === client.deviceId;
        }
        return !!lastToken && lastToken.token === token && lastToken.deviceId === client.deviceId;
      };

      /**
       * Queue the token request: the subscription as `web_token`, or
       * `BLACKLISTED` to take the token away from the user (the server
       * reads it as an empty token).
       */
      const sendToken = (subscription, key, scope, who) => {
        let token = BLACKLISTED_TOKEN;
        if (subscription) {
          try {
            token = JSON.stringify(subscription.toJSON());
          } catch (e) {
            ctx.logger.error(`sendPushToken, failed to serialize the subscription: ${e}`);
            return;
          }
        }
        if (subscription && tokenAlreadySent(token, subscription.endpoint)) {
          ctx.logger.debug(`sendPushToken, this token was already queued for this device ID ${autoSession() ? 'in this session' : 'on this page'}`);
        } else {
          if (!queueRequest({ token_session: 1, web_token: token, token_provider: TOKEN_PROVIDER }, who)) {
            ctx.logger.warn('sendPushToken, the request queue did not take the token; not recording it as registered');
            return;
          }
          lastToken = subscription ? { token, deviceId: client.deviceId } : null;
          if (subscription) setRecord('sessionToken', { endpoint: subscription.endpoint, deviceId: client.deviceId });
          else removeRecord('sessionToken');
        }
        if (subscription) {
          const inUseBefore = isConfigured();
          setRecord('endpoint', subscription.endpoint);
          setRecord('tokenOwner', { id: client.deviceId, type: numericType(client.deviceIdType) });
          if (key) setRecord('vapidKey', key);
          if (scope) setRecord('scope', scope);
          syncWorkerConfig();
          if (!inUseBefore) announce();
        }
      };

      const clearStoredSubscription = () => {
        for (const name of ['endpoint', 'vapidKey', 'scope', 'sessionToken', 'tokenOwner']) removeRecord(name);
      };

      const releaseTokenOf = (leaving) => {
        const registeredHere = records.endpoint || (lastToken && lastToken.deviceId === leaving.id);
        if (!registeredHere) return;
        ctx.logger.debug(`releasePushTokenOfLeavingUser, clearing the push token of device ID [${leaving.id}] before switching to a new user`);
        sendToken(null, undefined, undefined, leaving);
      };

      const merges = () => (Array.isArray(records.mergedIds) ? records.mergedIds.filter((p) => Array.isArray(p) && p.length === 2) : []);
      const rememberMerge = (fromId, toId) => {
        if (!isConfigured()) return;
        const from = String(fromId);
        const to = String(toId);
        const kept = merges().filter((p) => p[0] !== from && p[0] !== to);
        kept.push([from, to]);
        setRecord('mergedIds', kept.slice(-MAX_MERGED_DEVICE_IDS));
      };
      const forgetMerges = () => removeRecord('mergedIds');

      const otherOwner = (stamp) => {
        if (!stamp || (typeof stamp.device_id !== 'string' && typeof stamp.device_id !== 'number')) return null;
        let id = String(stamp.device_id);
        if (id === TEMPORARY_ID_VALUE) return null;
        let type = typeof stamp.t === 'number' ? stamp.t : 0;
        const merged = merges();
        for (let step = 0; step < merged.length && id !== String(client.deviceId); step++) {
          const into = merged.filter((p) => p[0] === id)[0];
          if (!into) break;
          id = into[1];
          // a device ID merge makes the new one developer supplied
          type = 0;
        }
        return id === String(client.deviceId) ? null : { id, type };
      };

      const isNewAction = (aid) => {
        if (!aid) return true;
        if (seenActionIds.indexOf(aid) !== -1) return false;
        seenActionIds.push(aid);
        if (seenActionIds.length > MAX_SEEN_ACTION_IDS) seenActionIds.shift();
        return true;
      };

      const notifyListener = (type, data) => {
        if (typeof listener !== 'function') return;
        const event = {
          type,
          messageId: data.messageId || '',
          title: data.title || '',
          message: data.message || '',
          url: data.url || '',
          buttons: Array.isArray(data.buttons) ? data.buttons : [],
          payload: data.payload || null,
        };
        if (type === 'clicked') {
          event.buttonIndex = typeof data.buttonIndex === 'number' ? data.buttonIndex : 0;
          event.buttonTitle = data.buttonTitle || '';
        }
        try {
          listener(event);
        } catch (e) {
          ctx.logger.error(`notifyPushListener, the push notification listener threw on [${type}]: ${e}`);
        }
      };

      const limits = () => ({
        maxKeyLength: ctx.behaviorSettings.get('lkl'),
        maxValueSize: ctx.behaviorSettings.get('lvs'),
        maxSegmentationValues: ctx.behaviorSettings.get('lsv'),
      });

      /**
       * Record a `[CLY]_push_action` event when push consent allows it and
       * send it at once, as the page usually navigates away.
       */
      const recordAction = (messageId, buttonIndex, clickedAt, owner) => {
        ctx.logger.info(`record_push_action, recording push action for message:[${messageId}], button:[${buttonIndex}]${owner ? `, device ID:[${owner.id}]` : ''}`);
        if (!messageId) {
          ctx.logger.warn('record_push_action, messageId is required');
          return;
        }
        if (!ctx.consent.has('push')) {
          ctx.logger.verbose('record_push_action, consent not given for push; the call is ignored');
          return;
        }
        const happenedAt = typeof clickedAt === 'number' && Number.isFinite(clickedAt) && clickedAt > 0 ? clickedAt : undefined;
        const outsideViews = !!owner || (!!happenedAt && happenedAt < listeningSince);
        const event = {
          key: '[CLY]_push_action',
          count: 1,
          segmentation: { i: messageId, b: typeof buttonIndex === 'number' ? buttonIndex : 0, p: 'w' },
          ...(happenedAt ? { timestamp: happenedAt } : {}),
        };
        const formatted = ctx.request.formatEvent(event, { serverLimits: limits, ...(outsideViews ? {} : { eventMetadata: ctx.eventMetadata }) });
        if (owner) {
          queueRequest({ events: [formatted] }, owner);
        } else {
          ctx.events.push(formatted);
          ctx.events.flush();
        }
        Promise.resolve(client.flush?.()).catch(() => { /* sent with the next heartbeat */ });
      };

      const handleAction = (data, source) => {
        const dealtWith = !!data.aid && seenActionIds.indexOf(data.aid) !== -1;
        const owner = dealtWith ? null : otherOwner(data.owner);
        if (!dealtWith && data.recorded !== true && data.owner !== null) {
          if (!ctx.consent.has('push')) {
            ctx.logger.debug(`handlePushAction, no push consent yet; leaving push action [${data.aid}] with the worker until it is given`);
            return;
          }
          if (owner && data.owner.recordable !== true) {
            ctx.logger.debug(`handlePushAction, push action [${data.aid}] belongs to device ID [${owner.id}], who had not allowed recording it; leaving it with the worker`);
            return;
          }
        }
        if (isNewAction(data.aid)) {
          if (data.recorded === true) {
            ctx.logger.debug(`handlePushAction, the worker already recorded push action [${data.aid}]`);
          } else if (data.owner === null) {
            ctx.logger.debug(`handlePushAction, push action [${data.aid}] was made while the visitor had opted out; not recording it`);
          } else {
            recordAction(data.messageId, data.buttonIndex, data.ts, owner);
          }
          if (!owner) notifyListener('clicked', data);
        } else {
          ctx.logger.debug(`handlePushAction, ignoring duplicate push action [${data.aid}]`);
        }
        postToWorker({ type: MSG.ACK, aid: data.aid }, source);
      };

      const checkWorkerVersion = (version) => {
        if (version === WORKER_VERSION || versionsWarned.indexOf(version) !== -1) return;
        versionsWarned.push(version);
        ctx.logger.warn(`checkPushWorkerVersion, the push service worker your site serves is version [${version}] while the SDK is version [${WORKER_VERSION}]; serve the countly_sw.js of the SDK version your pages run`);
      };

      const waitForWorker = (registration) => {
        if (registration.active) return Promise.resolve(registration);
        const worker = registration.installing || registration.waiting;
        if (!worker) return Promise.reject(new Error('service_worker_missing'));
        return new Promise((resolve, reject) => {
          const onStateChange = () => {
            if (worker.state === 'activated') {
              sdkRemoveListener(worker, 'statechange', onStateChange);
              resolve(registration);
            } else if (worker.state === 'redundant') {
              sdkRemoveListener(worker, 'statechange', onStateChange);
              reject(new Error('service_worker_redundant'));
            }
          };
          sdkAddListener(worker, 'statechange', onStateChange);
          onStateChange();
        });
      };

      const workerUrl = (swPath) => {
        const params = [];
        if (debugOn()) params.push('cly_debug=1');
        if (persistOff()) params.push('cly_persist=0');
        if (!params.length) return swPath;
        return `${swPath}${swPath.indexOf('?') === -1 ? '?' : '&'}${params.join('&')}`;
      };

      const resolveRegistration = (swPath, swScope, supplied) => {
        const provided = supplied || configuredRegistration;
        if (provided) {
          return Promise.resolve(provided).then((registration) => {
            if (!registration) throw new Error('service_worker_missing');
            if (provided === supplied) suppliedRegistration = registration;
            else if (configuredRegistration === provided) configuredRegistration = registration;
            return waitForWorker(registration);
          });
        }
        return navigator.serviceWorker.getRegistration(swScope).then((existing) => {
          const existingWorker = existing && (existing.active || existing.waiting || existing.installing);
          // getRegistration matches the longest scope prefix; only an exact scope can be replaced
          const ownsExactScope = existing && resolveUrl(existing.scope) === resolveUrl(swScope);
          const countlyScope = resolveUrl(swScope) === defaultScope(swPath);
          if (existingWorker && ownsExactScope && !countlyScope && stripQuery(existingWorker.scriptURL) !== stripQuery(resolveUrl(swPath))) {
            ctx.logger.error(`resolvePushRegistration, a different service worker ([${existingWorker.scriptURL}]) already owns scope [${existing.scope}]; import countly_sw.js into that worker and pass its registration as pushServiceWorkerRegistration, or leave the scope unset`);
            return null;
          }
          return navigator.serviceWorker.register(workerUrl(swPath), { scope: swScope }).then(waitForWorker);
        });
      };

      const registerSubscription = (subscription, key, scope, withdrawalsAtStart) => {
        let reason = null;
        if (records.optOut) reason = 'disabled';
        else if (!ctx.consent.has('push')) reason = 'no_consent';
        if (!reason) {
          sendToken(subscription, key, scope);
          return Promise.resolve({ subscribed: true, endpoint: subscription.endpoint });
        }
        if (reason === 'no_consent' && withdrawalsAtStart === consentWithdrawals) {
          return Promise.resolve({ subscribed: false, reason });
        }
        ctx.logger.warn(`enable_push_notifications, ${reason === 'disabled' ? 'push was disabled' : 'push consent was withdrawn'} while subscribing; dropping the subscription`);
        return Promise.resolve().then(() => subscription.unsubscribe()).catch((err) => {
          ctx.logger.warn(`enable_push_notifications, could not drop the subscription: ${err}`);
        }).then(() => ({ subscribed: false, reason }));
      };

      const subscribeAndRegister = (registration, key, keyBytes, withdrawalsAtStart, privateRegistration) => registration.pushManager.getSubscription().then((existing) => {
        if (existing && subscriptionUsesKey(existing, keyBytes, records.vapidKey, key)) {
          return registerSubscription(existing, key, registration.scope, withdrawalsAtStart);
        }
        let unsubscribed = Promise.resolve();
        if (existing) {
          if (!isCountlySubscription(existing, privateRegistration)) {
            ctx.logger.error(`subscribeAndRegisterToken, the service worker at scope [${registration.scope}] holds a push subscription that is not Countly's; give Countly a scope of its own`);
            return { subscribed: false, reason: 'subscription_conflict' };
          }
          // subscribe() with another key is refused while this subscription exists
          unsubscribed = existing.unsubscribe().catch((err) => ctx.logger.warn(`subscribeAndRegisterToken, unsubscribe failed, continuing: ${err}`));
        }
        return unsubscribed
          .then(() => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes }))
          .then((subscription) => registerSubscription(subscription, key, registration.scope, withdrawalsAtStart));
      });

      const withTimeout = (attempt, ms) => new Promise((resolve, reject) => {
        const timer = sdkSetTimeout(() => {
          ctx.logger.error(`enable_push_notifications, the browser did not finish subscribing within [${ms}] ms; giving up on this attempt`);
          resolve({ subscribed: false, reason: 'timeout' });
        }, ms);
        attempt.then((result) => { sdkClearTimeout(timer); resolve(result); }, (err) => { sdkClearTimeout(timer); reject(err); });
      });

      const requestPermission = () => {
        if (Notification.permission === 'granted' || Notification.permission === 'denied') return Promise.resolve(Notification.permission);
        return new Promise((resolve) => {
          let pending;
          try {
            pending = Notification.requestPermission(resolve);
          } catch (e) {
            ctx.logger.error(`requestNotificationPermission, failed to request notification permission: ${e}`);
            resolve('denied');
            return;
          }
          if (pending && typeof pending.then === 'function') pending.then(resolve, () => resolve('denied'));
        });
      };

      const enable = (callOpts = {}) => {
        ctx.logger.info('enable_push_notifications, enabling push notifications');
        if (!isSupported(true)) {
          ctx.logger.warn('enable_push_notifications, web push is not supported in this environment');
          return Promise.resolve({ subscribed: false, reason: 'unsupported' });
        }
        if (!ctx.consent.has('push')) {
          ctx.logger.warn('enable_push_notifications, consent for [push] is not given');
          return Promise.resolve({ subscribed: false, reason: 'no_consent' });
        }
        const key = callOpts.push_vapid_public_key || vapidKey();
        if (!key) {
          ctx.logger.error('enable_push_notifications, push_vapid_public_key is required');
          return Promise.resolve({ subscribed: false, reason: 'missing_vapid_key' });
        }
        const keyBytes = base64UrlToBytes(key);
        if (!keyBytes || keyBytes.length !== VAPID_KEY_LENGTH || keyBytes[0] !== VAPID_KEY_PREFIX) {
          ctx.logger.error(`enable_push_notifications, push_vapid_public_key is not a base64-url encoded uncompressed P-256 public key:[${key}]`);
          return Promise.resolve({ subscribed: false, reason: 'invalid_vapid_key' });
        }
        const swPath = callOpts.push_service_worker_path || workerPath();
        const swScope = scopeFor(callOpts);
        removeRecord('optOut');
        if (enableInFlight) return enableInFlight;
        if (callOpts.push_service_worker_registration) suppliedRegistration = callOpts.push_service_worker_registration;
        const withdrawalsAtStart = consentWithdrawals;
        // asked before anything asynchronous: browsers refuse a prompt once the user gesture is gone
        enableInFlight = requestPermission().then((permission) => {
          if (permission !== 'granted') return { subscribed: false, reason: permission || 'denied' };
          return resolveRegistration(swPath, swScope, callOpts.push_service_worker_registration).then((registration) => {
            if (!registration) return { subscribed: false, reason: 'service_worker_conflict' };
            registrationInUse = registration;
            const privateRegistration = isPrivateRegistration(registration, swPath);
            if (privateRegistration) {
              Promise.resolve().then(() => registration.update()).catch((err) => ctx.logger.debug(`updatePushWorker, could not look for a newer worker: ${errorText(err)}`));
            }
            return withTimeout(subscribeAndRegister(registration, key, keyBytes, withdrawalsAtStart, privateRegistration), subscribeTimeout());
          });
        }).catch((err) => {
          const message = err && err.message ? err.message : String(err);
          if (message === 'service_worker_redundant' || message === 'service_worker_missing') return { subscribed: false, reason: message };
          ctx.logger.error(`enable_push_notifications, failed to enable push notifications: ${err}`);
          return { subscribed: false, reason: 'error', error: errorText(err) };
        }).then((result) => {
          enableInFlight = null;
          return result;
        });
        return enableInFlight;
      };

      const unsubscribe = (callOpts = {}) => {
        const hadToken = !!records.endpoint || !!lastToken;
        const wasInUse = isConfigured();
        const lookup = callOpts.push_service_worker_scope ? registrationAt(callOpts.push_service_worker_scope) : lookUpRegistration();
        let registration = null;
        return lookup.then((found) => {
          registration = found;
          return registration ? registration.pushManager.getSubscription() : null;
        }).then((subscription) => {
          if (subscription && !isCountlySubscription(subscription, isPrivateRegistration(registration, workerPath()))) {
            ctx.logger.debug(`disable_push_notifications, the subscription at scope [${registration.scope}] belongs to another push provider; leaving it alone`);
            return false;
          }
          return subscription ? subscription.unsubscribe().then(() => true) : false;
        }).then((hadSubscription) => {
          if (halted) return { unsubscribed: true };
          clearStoredSubscription();
          if ((hadSubscription || hadToken) && ctx.tracking.isOptedOut()) {
            ctx.logger.debug('disable_push_notifications, the visitor opted out, so no request is sent');
          } else if (hadSubscription || hadToken) {
            sendToken(null);
          }
          syncWorkerConfig(wasInUse);
          return { unsubscribed: true };
        }).catch((err) => {
          ctx.logger.error(`disable_push_notifications, failed to disable push notifications: ${err}`);
          return { unsubscribed: false, reason: 'error', error: errorText(err) };
        });
      };

      const autoRegister = (keepRegistered) => {
        if (halted || !vapidKey()) return;
        if (!autoRegisterOn() && !(keepRegistered === true && records.endpoint)) return;
        if (records.optOut) {
          ctx.logger.debug('autoRegisterPush, push was disabled explicitly; waiting for enable_push_notifications');
          return;
        }
        if (!isSupported(true) || Notification.permission !== 'granted') return;
        if (!ctx.consent.has('push')) return;
        enable().then((result) => {
          if (result && result.subscribed) {
            ctx.logger.debug(`autoRegisterPush, Silent registration done, endpoint: [${result.endpoint}]`);
          } else {
            ctx.logger.warn(`autoRegisterPush, Silent registration did not subscribe, reason: [${result && result.reason}]${result && result.error ? ` ${result.error}` : ''}`);
          }
        });
      };

      const handleMessage = (event) => {
        const data = event && event.data;
        if (!data || !isConfigured() || (data.scope && resolveUrl(data.scope) !== ownScope())) return;
        if (data.type === MSG.ACTION) handleAction(data, event.source);
        else if (data.type === MSG.RECEIVED) notifyListener('received', data);
        else if (data.type === MSG.CLOSED) notifyListener('closed', data);
        else if (data.type === MSG.LOG) {
          const log = { error: 'error', warn: 'warn', info: 'info' }[data.level] || 'debug';
          ctx.logger[log](`[SW] ${data.message}`);
        } else if (data.type === MSG.SUBSCRIPTION_CHANGE) {
          ctx.logger.debug('initPushMessageListener, the browser replaced the push subscription');
          autoRegister(true);
        } else if (data.type === MSG.WORKER_VERSION) {
          checkWorkerVersion(data.version);
        }
      };

      const waitingMessages = [];
      const initListener = () => {
        if (!isSupported(false)) return;
        seenActionIds = [];
        listeningSince = Date.now();
        try {
          messageHandler = (event) => {
            if (!recordsLoaded) {
              waitingMessages.push(event);
              return;
            }
            handleMessage(event);
          };
          sdkAddListener(navigator.serviceWorker, 'message', messageHandler);
        } catch (e) {
          ctx.logger.error(`initPushMessageListener, failed to register the service worker message listener: ${e}`);
        }
      };

      /**
       * Take the token away from a user who left without this page seeing
       * it, as when the stored device ID was cleared at init: the token
       * registered for them goes, unless they were merged into the current user,
       * and so do the device IDs that were merged into theirs.
       */
      const releaseTokenOfUserLeftBefore = () => {
        if (cfg().clearStoredID === true && !merges().some((pair) => String(pair[1]) === String(client.deviceId))) forgetMerges();
        const owner = records.tokenOwner;
        if (!records.endpoint || !owner || owner.id === client.deviceId || client.deviceId === TEMPORARY_ID_VALUE) return;
        if (otherOwner({ device_id: owner.id, t: owner.type }) === null) return;
        const wasInUse = isConfigured();
        releaseTokenOf({ id: owner.id, type: owner.type });
        removeRecord('endpoint');
        removeRecord('tokenOwner');
        forgetMerges();
        if (wasInUse && !isConfigured()) findRegistration().then(() => syncWorkerConfig(true));
      };

      /**
       * Take the token away once when the notification permission was taken
       * back since the token was registered: the browser keeps no
       * subscription that can be shown, so the server should stop sending.
       */
      const releaseTokenIfPermissionRevoked = () => {
        if (!records.endpoint || !isSupported(true) || Notification.permission === 'granted') return;
        const owner = records.tokenOwner;
        ctx.logger.debug(`releasePushTokenWithoutPermission, the notification permission is:[${Notification.permission}]; clearing the push token once`);
        const wasInUse = isConfigured();
        // looked up before the scope it was registered under goes with the records
        const found = findRegistration();
        // without a stored owner, as in the records of countly-sdk-js, the token is the current user's
        if (!owner || owner.id !== TEMPORARY_ID_VALUE) sendToken(null, undefined, undefined, owner ? { id: owner.id, type: owner.type } : undefined);
        clearStoredSubscription();
        forgetMerges();
        found.then(() => syncWorkerConfig(wasInUse));
      };

      const start = () => {
        if (halted) return;
        releaseTokenOfUserLeftBefore();
        releaseTokenIfPermissionRevoked();
        for (const event of waitingMessages.splice(0)) handleMessage(event);
        if (messageHandler && isConfigured()) announce();
        if (isSupported(true)) sdkSetTimeout(() => autoRegister(), 1);
      };

      const removeListener = () => {
        if (!isSupported(false)) return;
        try {
          if (messageHandler) {
            sdkRemoveListener(navigator.serviceWorker, 'message', messageHandler);
            messageHandler = null;
          }
          sdkRemoveListener(navigator.serviceWorker, 'controllerchange', drainPendingActions);
        } catch (e) {
          ctx.logger.error(`removePushMessageListener, failed to remove the service worker message listener: ${e}`);
        }
      };

      initListener();
      const recordsReady = loadRecords().then(() => { recordsLoaded = true; }, () => { recordsLoaded = true; });
      recordsReady.then(start).catch((e) => ctx.logger.error(`webPush, could not start: ${e}`));

      /** End push for a visitor who withdrew or refused the consent, also a subscription still being made. */
      const withdraw = () => {
        consentWithdrawals++;
        syncWorkerConfig();
        unsubscribe({});
      };
      // an earlier visit can have subscribed this browser
      ctx.bus.on(BusEvent.CONSENT_REFUSED, () => { if (records.endpoint && isSupported(false)) withdraw(); });

      ctx.onConsentChanged(({ silent } = {}) => {
        const has = ctx.consent.has('push');
        if (has === hadPushConsent) return;
        hadPushConsent = has;
        if (has) {
          sdkSetTimeout(() => {
            if (isConfigured()) drainPendingActions();
            autoRegister();
          }, 1);
        } else if (silent === true) {
          // consents reset for a new user: the previous user's token is taken back with the device ID change
          syncWorkerConfig();
        } else if (isSupported(false)) {
          withdraw();
        }
      });

      ctx.onDeviceIdChanged(({ before, after, merge } = {}) => {
        const leaving = identity;
        identity = { id: client.deviceId, type: client.deviceIdType };
        if (after === TEMPORARY_ID_VALUE) {
          const wasInUse = isConfigured();
          if (leaving.id !== TEMPORARY_ID_VALUE) {
            releaseTokenOf(leaving);
            removeRecord('endpoint');
            forgetMerges();
          }
          syncWorkerConfig(wasInUse);
          return;
        }
        if (before === TEMPORARY_ID_VALUE) {
          // a token queued in offline mode is rewritten to the new ID by the request queue
          if (lastToken && lastToken.deviceId === TEMPORARY_ID_VALUE) lastToken = { ...lastToken, deviceId: client.deviceId };
          if (records.sessionToken && records.sessionToken.deviceId === TEMPORARY_ID_VALUE) setRecord('sessionToken', { ...records.sessionToken, deviceId: client.deviceId });
          if (records.tokenOwner && records.tokenOwner.id === TEMPORARY_ID_VALUE) setRecord('tokenOwner', { id: client.deviceId, type: numericType(client.deviceIdType) });
          syncWorkerConfig(true);
          autoRegister();
          return;
        }
        const wasInUse = isConfigured();
        if (merge === true) {
          rememberMerge(before, after);
        } else {
          releaseTokenOf(leaving);
          removeRecord('endpoint');
          forgetMerges();
        }
        syncWorkerConfig(wasInUse);
        if (merge !== true) autoRegister();
      });

      ctx.onSessionBegan(({ resumed } = {}) => {
        if (resumed) return;
        removeRecord('sessionToken');
        if (autoSession() && lastToken) autoRegister(true);
      });

      const sendTokenAgain = () => {
        if (halted || !records.endpoint) return;
        lastToken = null;
        removeRecord('sessionToken');
        autoRegister(true);
      };
      ctx.bus.on(BusEvent.SERVER_URL_CHANGED, sendTokenAgain);
      ctx.bus.on(BusEvent.APP_KEY_CHANGED, () => {
        syncWorkerConfig();
        sendTokenAgain();
      });

      ctx.bus.on(BusEvent.OPTED_OUT, () => {
        forgetMerges();
        syncWorkerConfig();
        if (!isConfigured() || !isSupported(false)) return;
        setRecord('optOut', 1);
        unsubscribe({});
      });
      ctx.bus.on(BusEvent.OPTED_IN, () => syncWorkerConfig());
      ctx.onBehaviorSettingsChanged(() => syncWorkerConfig());

      ctx.onHalt(() => {
        clearStoredSubscription();
        halted = true;
        removeListener();
      });
      ctx.onDestroy(() => {
        halted = true;
        removeListener();
      });

      return {
        /**
         * Ask for notification permission (call it from a user gesture),
         * subscribe this browser and register its token. Lifts an earlier
         * disable(). Concurrent calls share one run.
         * @param {{ push_vapid_public_key?: string, push_service_worker_path?: string,
         *           push_service_worker_scope?: string, push_service_worker_registration?: any }} [callOpts]
         * @returns {Promise<{ subscribed: boolean, endpoint?: string, reason?: string, error?: string }>}
         *   reason: unsupported, no_consent, missing_vapid_key, invalid_vapid_key, denied, default,
         *   service_worker_conflict, service_worker_missing, service_worker_redundant, timeout,
         *   subscription_conflict, disabled or error
         */
        enable(callOpts) {
          // the permission prompt needs the user gesture, so nothing is awaited once the records are loaded
          return recordsLoaded ? enable(callOpts || {}) : recordsReady.then(() => enable(callOpts || {}));
        },

        /**
         * Unsubscribe Countly's subscription, take the token away from the
         * user and remember the opt-out until enable() is called. Works
         * without the push consent.
         * @param {{ push_service_worker_scope?: string }} [callOpts]
         * @returns {Promise<{ unsubscribed: boolean, reason?: string, error?: string }>}
         */
        disable(callOpts) {
          ctx.logger.info('disable_push_notifications, disabling push notifications');
          if (!isSupported(false)) return Promise.resolve({ unsubscribed: false, reason: 'unsupported' });
          return recordsReady.then(() => {
            setRecord('optOut', 1);
            return unsubscribe(callOpts || {});
          });
        },

        /**
         * Set the function told when a notification is received, clicked or
         * closed, or null to remove it.
         * @param {Function|null} next
         */
        setListener(next) {
          ctx.logger.info(`set_push_notification_listener, ${typeof next === 'function' ? 'setting' : 'removing'} the push notification listener`);
          listener = typeof next === 'function' ? next : null;
        },

        /**
         * Record a notification tap as a `[CLY]_push_action` event and send
         * it at once.
         * @param {string} messageId
         * @param {number} [buttonIndex] - 0 for the body, 1+ for a button
         */
        recordAction(messageId, buttonIndex) { recordAction(messageId, buttonIndex); },
      };
    },
  };
}
