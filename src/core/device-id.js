import { DeviceIdType, TEMPORARY_ID_VALUE, BusEvent } from './constants.js';
import { randomUUID } from './runtime-uuid.js';

const storageKey = (appKey) => `countly:${appKey}:deviceId`;
const beforeOfflineKey = (appKey) => `countly:${appKey}:deviceIdBeforeOffline`;

/**
 * Whether a device ID value can be used: a non-empty string. Null, an empty
 * string and other types count as not given (guide § Device ID Management).
 * @param {any} value
 * @returns {boolean}
 */
export const isUsableDeviceId = (value) => typeof value === 'string' && value.length > 0;

/**
 * Synchronous constructor. Initial state is derived from config without touching
 * storage. Call .rehydrate() to read any previously stored ID; if a stored ID is
 * found it supersedes the sync-init value and emits DEVICE_ID_CHANGED
 * if the value actually changed.
 *
 * @param {Object} cfg
 * @param {string} cfg.appKey
 * @param {import('./types.js').Storage} cfg.storage
 * @param {{ emit: Function }} cfg.bus
 * @param {{ warn?: Function }} [cfg.logger]
 * @param {string} [cfg.deviceId]
 * @param {boolean} [cfg.offlineMode]
 * @param {boolean} [cfg.clearStoredID]
 * @param {{ id: string, type?: string }} [cfg.initialDeviceState] - pre-resolved
 *   STORED identity for platforms with synchronous storage (legacy browser
 *   build); takes precedence over deviceId/offlineMode (stored-wins).
 *   IGNORED when clearStoredID is set — the clear flow owns identity then
 *   (flush under the stored id, then fresh acquisition).
 * @param {{ id: string, type?: string }} [cfg.freshDeviceState] - the sync-init
 *   identity to use as the FRESH acquisition (NOT subject to stored-wins).
 *   Unlike initialDeviceState it is honoured EVEN under clearStoredID: it
 *   represents "what fresh acquisition should yield", exactly the role of the
 *   legacy `?cly_device_id=` URL id under clear_stored_id (
 *   init-scenarios; guide truth table "clear-flag + URL → Sets URL Provided
 *   ID"). The clear flow still flushes the previous session under the STORED
 *   id, then persists THIS fresh state. Resolution order:
 *   initialDeviceState (non-clear) → freshDeviceState → deviceId →
 *   offlineMode → UUID. type is whitelisted via safeIdType.
 */
export function createDeviceIdManager(cfg) {
  const { appKey, storage, bus, logger, onBeforeNonMergeChange, onBeforeMergeChange } = cfg;

  const persist = (key, value) => Promise.resolve(storage.set(key, value)).catch((err) => {
    logger?.error?.('storage write failed', { key, err });
    logger?.code?.('e501');
  });

  const safeIdType = (raw) => (Object.values(DeviceIdType).includes(raw) ? raw : DeviceIdType.SDK_GENERATED);

  const adoptedIdType = (raw) => (raw === undefined || raw === null ? DeviceIdType.DEVELOPER_SUPPLIED : safeIdType(raw));

  const usableState = (s) => s && typeof s.id === 'string' && s.id.length > 0;

  const storedUsable = !cfg.clearStoredID && usableState(cfg.initialDeviceState);
  const storedType = storedUsable ? safeIdType(cfg.initialDeviceState.type) : undefined;
  let state;
  if (storedUsable && storedType !== DeviceIdType.TEMPORARY_ID) {
    state = { id: String(cfg.initialDeviceState.id), type: storedType };
  } else if (usableState(cfg.freshDeviceState)) {
    state = { id: String(cfg.freshDeviceState.id), type: safeIdType(cfg.freshDeviceState.type) };
  } else if (isUsableDeviceId(cfg.deviceId)) {
    state = { id: cfg.deviceId, type: DeviceIdType.DEVELOPER_SUPPLIED };
  } else if (storedUsable && storedType === DeviceIdType.TEMPORARY_ID) {
    state = { id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID };
  } else if (cfg.offlineMode) {
    state = { id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID };
  } else {
    state = { id: randomUUID(), type: DeviceIdType.SDK_GENERATED };
  }

  const emit = (before, after, merge) => {
    bus.emit(BusEvent.DEVICE_ID_CHANGED, { before, after, merge });
  };

  let previousState = null;

  const forgetPreviousState = () => {
    previousState = null;
    Promise.resolve(storage.remove(beforeOfflineKey(appKey))).catch(() => { /* best-effort */ });
  };

  /**
   * Enter offline mode at runtime like a change without merge to the
   * placeholder: the pending data is recorded under the current ID first,
   * and the current ID is stored so that disableOfflineMode() can return to
   * it, also after a restart.
   */
  const enterTemporaryIdMode = () => {
    if (state.type === DeviceIdType.TEMPORARY_ID) {
      logger?.warn?.('enterTemporaryIdMode: already in temporary-id mode; ignoring');
      return;
    }
    onBeforeNonMergeChange?.();
    previousState = { ...state };
    persist(beforeOfflineKey(appKey), JSON.stringify(previousState));
    const before = state.id;
    state = { id: TEMPORARY_ID_VALUE, type: DeviceIdType.TEMPORARY_ID };
    persist(storageKey(appKey), JSON.stringify(state));
    emit(before, state.id, false);
  };

  const exitTemporaryIdMode = (newId) => {
    if (state.type !== DeviceIdType.TEMPORARY_ID) {
      logger?.warn?.('exitTemporaryIdMode: not in temporary-id mode; ignoring');
      return;
    }
    const before = state.id;
    if (typeof newId === 'string' && newId.length > 0) {
      state = { id: newId, type: DeviceIdType.DEVELOPER_SUPPLIED };
    } else if (previousState && previousState.type !== DeviceIdType.TEMPORARY_ID) {
      state = { ...previousState };
    } else {
      state = { id: randomUUID(), type: DeviceIdType.SDK_GENERATED };
    }
    forgetPreviousState();
    persist(storageKey(appKey), JSON.stringify(state));
    emit(before, state.id, undefined);
  };

  /**
   * Leave offline mode for the ID that was stored when it began, or for a new
   * one. The ID changes at once where the storage can be read at once.
   * @returns {Promise<void>}
   */
  const exitTemporaryIdModeFromStorage = async () => {
    if (state.type !== DeviceIdType.TEMPORARY_ID) {
      logger?.warn?.('exitTemporaryIdModeFromStorage: not in temporary-id mode; ignoring');
      return;
    }
    if (previousState && previousState.type !== DeviceIdType.TEMPORARY_ID) {
      exitTemporaryIdMode();
      return;
    }
    let stored = null;
    for (const key of [beforeOfflineKey(appKey), storageKey(appKey)]) {
      if (stored) break;
      try { stored = typeof storage.getSync === 'function' ? storage.getSync(key) : await storage.get(key); } catch { stored = null; }
    }
    let parsed = null;
    if (stored) { try { parsed = JSON.parse(stored); } catch { parsed = null; } }
    const before = state.id;
    if (parsed && typeof parsed.id === 'string' && parsed.id.length > 0 && parsed.id !== TEMPORARY_ID_VALUE) {
      state = { id: parsed.id, type: adoptedIdType(parsed.type) };
    } else {
      state = { id: randomUUID(), type: DeviceIdType.SDK_GENERATED };
    }
    forgetPreviousState();
    await persist(storageKey(appKey), JSON.stringify(state));
    emit(before, state.id, undefined);
  };

  return {
    current()       { return { ...state }; },
    isTemporary()           { return state.type === DeviceIdType.TEMPORARY_ID; },
    enterTemporaryIdMode,
    exitTemporaryIdMode,
    exitTemporaryIdModeFromStorage,

    /**
     * Cross-tab id override — the storage-sync channel (legacy
     * #onStorageChange 'cly_id', via the legacy entry's window
     * 'storage' listener). Assigns the RAW value — ''
     * and null included, exactly like legacy's `this.device_id = newValue` —
     * with NO DEVICE_ID_CHANGED (legacy storage sync has none of the
     * change-id side effects: no merge request, no session restart, no
     * consent reset). Type is left unchanged — legacy tracks cly_id_type as
     * a separate storage key.
     *
     * CONCRETE (non-empty string) ids also reconcile the persisted modern
     * identity: the legacy entry sync-persists the init identity, and the
     * async rehydrate() would otherwise ADOPT that stored value back over
     * this override (stored-wins) — reverting it before the next queue fold
     * (multi_instance spec). Matches the legacy post-condition too: the
     * writing tab already updated storage, so storage and RAM agree. No
     * event loop: same-document writes don't fire storage events, and other
     * tabs' listeners only match `${appKey}/cly_id`-shaped keys, not the
     * modern `countly:` key. Degenerate values (''/null) stay RAM-only.
     *
     * @param {string|null} raw
     * @param {string} [type] - the stored type of the ID, kept when it is a known type
     */
    overrideId(raw, type) {
      state = { ...state, id: raw, ...(Object.values(DeviceIdType).includes(type) ? { type } : {}) };
      if (typeof raw === 'string' && raw.length > 0) {
        persist(storageKey(appKey), JSON.stringify(state));
      }
    },

    /**
     * Read stored device-id from storage. If one is present AND clearStoredID
     * was not set, replace current sync-init state with it. The
     * stored value wins over both config.deviceId and config.offlineMode.
     * Emits DEVICE_ID_CHANGED iff the id actually changes.
     *
     * @param {(oldState: { id: string, type: string }) => (void|Promise<void>)} [onBeforeClear]
     *   guide clear-flow step 2: invoked with the resolved OLD (stored)
     *   identity BEFORE it is cleared, so the host can flush the previous
     *   session's pending events UNDER THE OLD ID. The old identity is passed
     *   EXPLICITLY (not by mutating the live device-id state) so a concurrent
     *   enqueue during this async window cannot observe — and freeze its `t`
     *   to — the old type. Skipped when the stored value is the temporary-id
     *   placeholder (guide: avoid sending orphaned offline data).
     */
    async rehydrate(onBeforeClear) {
      if (cfg.clearStoredID) {
        let storedRaw = null;
        try { storedRaw = await storage.get(storageKey(appKey)); } catch { storedRaw = null; }
        if (storedRaw && typeof onBeforeClear === 'function') {
          let parsed = null;
          try { parsed = JSON.parse(storedRaw); }
          catch { parsed = null; }
          if (parsed && parsed.id && parsed.id !== TEMPORARY_ID_VALUE) {
            const oldState = { id: String(parsed.id), type: safeIdType(parsed.type) };
            try {
              await onBeforeClear(oldState);
            } catch { /* a flush error must not abort the clear flow */ }
          }
        }
        try { await storage.remove(storageKey(appKey)); } catch { /* swallow */ }
        await persist(storageKey(appKey), JSON.stringify(state));
        return;
      }
      let stored;
      try { stored = await storage.get(storageKey(appKey)); }
      catch { return; }
      if (!stored) {
        await persist(storageKey(appKey), JSON.stringify(state));
        return;
      }
      let parsed;
      try { parsed = JSON.parse(stored); } catch {
        await persist(storageKey(appKey), JSON.stringify(state));
        return;
      }
      if (parsed && parsed.id === TEMPORARY_ID_VALUE && isUsableDeviceId(cfg.deviceId)) {
        await persist(storageKey(appKey), JSON.stringify(state));
        return;
      }
      if (parsed && parsed.id === state.id && parsed.type === state.type) return;
      const before = state.id;
      state = { id: String(parsed.id), type: adoptedIdType(parsed.type) };
      emit(before, state.id, undefined);
    },

    setID(newId) {
      logger?.info?.(`setID, changing the device id to:[${newId}]`);
      if (typeof newId !== 'string' || newId.length === 0) {
        logger?.warn?.('setID, invalid id (must be non-empty string); ignoring', { newId });
        logger?.code?.('w601');
        return;
      }
      if (newId === state.id) {
        logger?.debug?.('device id unchanged; ignoring', { newId });
        return;
      }
      if (newId === TEMPORARY_ID_VALUE) {
        logger?.warn?.('the temporary-id placeholder is reserved; use enableOfflineMode()', { newId });
        logger?.code?.('w601');
        return;
      }
      if (state.type === DeviceIdType.TEMPORARY_ID) {
        exitTemporaryIdMode(newId);
        return;
      }
      const merge = state.type === DeviceIdType.SDK_GENERATED;
      const before = state.id;
      if (merge) onBeforeMergeChange?.(newId);
      else onBeforeNonMergeChange?.(newId);
      state = { id: newId, type: DeviceIdType.DEVELOPER_SUPPLIED };
      persist(storageKey(appKey), JSON.stringify(state));
      emit(before, state.id, merge);
    },
    changeDeviceID(newId, opts) {
      const merge = !!opts && opts.merge === true;
      logger?.info?.(`changeDeviceID, changing the device id to:[${newId}], merge:[${merge}]`);
      if (typeof newId !== 'string' || newId.length === 0) {
        logger?.warn?.('changeDeviceID, invalid id (must be non-empty string); ignoring', { newId });
        logger?.code?.('w601');
        return;
      }
      if (newId === state.id) {
        logger?.debug?.('device id unchanged; ignoring', { newId });
        return;
      }
      if (newId === TEMPORARY_ID_VALUE) {
        logger?.warn?.('the temporary-id placeholder is reserved; use enableOfflineMode()', { newId });
        logger?.code?.('w601');
        return;
      }
      if (state.type === DeviceIdType.TEMPORARY_ID) {
        exitTemporaryIdMode(newId);
        return;
      }
      const before = state.id;
      if (merge) onBeforeMergeChange?.(newId);
      else onBeforeNonMergeChange?.(newId);
      state = { id: newId, type: DeviceIdType.DEVELOPER_SUPPLIED };
      persist(storageKey(appKey), JSON.stringify(state));
      emit(before, state.id, merge);
    },
  };
}
