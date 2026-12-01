import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { sessions } from '../../../../src/plugins/sessions/index.js';
import { orientation } from '../../../../src/plugins/browser/orientation/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

/**
 * Build a fake `window` target with controllable matchMedia + addEventListener.
 * Lets tests flip orientation and dispatch the change synchronously without
 * depending on happy-dom's matchMedia behavior (which is a stub returning
 * { matches: false } across versions).
 * @param {boolean} [initialPortrait] - initial orientation reported by matchMedia
 * @returns {object} a fake Window with test helpers (_setPortrait etc.)
 */
function makeFakeWindow(initialPortrait = true) {
  const listeners = { orientationchange: new Set() };
  const mediaListeners = new Set();
  let portrait = initialPortrait;
  const win = {
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = new Set();
      listeners[type].add(fn);
    },
    removeEventListener(type, fn) {
      listeners[type]?.delete(fn);
    },
    matchMedia(query) {
      // Single observable MediaQueryList for the portrait query.
      return {
        get matches() { return query.includes('portrait') ? portrait : !portrait; },
        addEventListener(_type, fn) { mediaListeners.add(fn); },
        removeEventListener(_type, fn) { mediaListeners.delete(fn); },
      };
    },
    // Test helpers (not part of Window):
    _setPortrait(v) { portrait = v; for (const fn of mediaListeners) fn({}); },
    _dispatchOrientationChange() { for (const fn of listeners.orientationchange) fn({}); },
    _listenerCount(type) { return listeners[type]?.size ?? 0; },
    _mediaListenerCount() { return mediaListeners.size; },
  };
  return win;
}

const orientationEvents = (client) => inspectRequests(client.config.transport).sent
  .flatMap(r => r.payload.events ?? [])
  .filter(e => e.key === '[CLY]_orientation');

describe('browser orientation plugin', () => {
  it('emits NOTHING on install (no session yet)', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.flush();

    expect(orientationEvents(client)).toHaveLength(0);
  });

  it('emits the current orientation on session begin', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.ready;
    client.sessions.begin();
    await client.flush();

    const evs = orientationEvents(client);
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation).toEqual({ mode: 'portrait' });
  });

  it('disableOrientationTracking:true → no orientation events and no listeners wired', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient({ disableOrientationTracking: true })
      .use(events()).use(sessions()).use(orientation({ target: win }));
    await client.ready;
    client.sessions.begin();   // would normally re-report orientation
    win._setPortrait(false);   // a rotation that would normally emit
    await client.flush();

    expect(orientationEvents(client)).toHaveLength(0);
    expect(win._mediaListenerCount()).toBe(0);
    expect(win._listenerCount('orientationchange')).toBe(0);
  });

  it('re-reports orientation on each session begin even when the mode is unchanged', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.ready;
    client.sessions.begin();
    await client.flush();
    client.sessions.end();
    client.sessions.begin();                       // same orientation, new session
    await client.flush();

    const evs = orientationEvents(client);
    expect(evs).toHaveLength(2);
    expect(evs[0].segmentation.mode).toBe('portrait');
    expect(evs[1].segmentation.mode).toBe('portrait');
  });

  it('emits a new event when orientation changes (via matchMedia)', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.ready;
    client.sessions.begin();
    await client.flush();
    win._setPortrait(false);
    await client.flush();

    const evs = orientationEvents(client);
    expect(evs).toHaveLength(2);
    expect(evs[0].segmentation.mode).toBe('portrait');
    expect(evs[1].segmentation.mode).toBe('landscape');
  });

  it('does not double-emit when both matchMedia and orientationchange fire for the same rotation', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.ready;
    client.sessions.begin();
    await client.flush();
    win._setPortrait(false);                       // matchMedia fires
    win._dispatchOrientationChange();              // orientationchange fires (still landscape)
    await client.flush();

    const evs = orientationEvents(client);
    // 1 on session-begin + 1 for the rotation; the dupe is suppressed.
    expect(evs).toHaveLength(2);
  });

  it('destroy removes the listeners', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(events()).use(sessions()).use(orientation({ target: win }));
    await client.flush();
    expect(win._listenerCount('orientationchange')).toBe(1);
    expect(win._mediaListenerCount()).toBe(1);

    await client.destroy();
    expect(win._listenerCount('orientationchange')).toBe(0);
    expect(win._mediaListenerCount()).toBe(0);
  });

  it('emits nothing once `users` consent is removed', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient({ requireConsent: true, consent: ['users', 'events', 'sessions'] }).use(events()).use(sessions()).use(orientation({ target: win })); // requireConsent: legacy semantics — removal only gates when consent is managed
    await client.ready;
    client.sessions.begin();
    await client.flush();
    client.removeConsent('users');
    win._setPortrait(false);
    await client.flush();

    const evs = orientationEvents(client);
    // Only the event from the session-begin before consent was removed.
    expect(evs).toHaveLength(1);
    expect(evs[0].segmentation.mode).toBe('portrait');
  });

  it('does not install when `events` plugin is missing (requiresMet=false)', async () => {
    const win = makeFakeWindow(true);
    const client = createTestClient().use(orientation({ target: win }));
    await client.flush();
    // No listeners registered when the dependency is unmet.
    expect(win._listenerCount('orientationchange')).toBe(0);
    expect(win._mediaListenerCount()).toBe(0);
    // recordNow() is a safe no-op.
    expect(() => client.orientation.recordNow()).not.toThrow();
  });
});
