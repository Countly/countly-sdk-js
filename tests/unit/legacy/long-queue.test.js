import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const APP = 'LONG_QUEUE_KEY';
const KEY = `${APP}/cly_queue`;
const read = (storage) => JSON.parse(storage.getItem(KEY) ?? '[]');
const names = (list) => list.map((request) => (request.user_details ? JSON.parse(request.user_details).name : request.n)).filter((name) => name !== undefined);
const waiting = (count) => Array.from({ length: count }, (_, n) => ({ app_key: APP, device_id: 'visitor', n, timestamp: Date.now(), events: '[{"key":"kept","count":1}]' }));
let originalFetch;

const start = async () => {
  Countly.init({ app_key: APP, url: 'https://try.count.ly', device_id: 'visitor' });
  // the first request fails, so nothing can be sent for a while
  await vi.advanceTimersByTimeAsync(1000);
};
const saveUser = (name) => {
  Countly.user_details({ name });
  Countly.userData.save();
};

describe('a long request queue while the server cannot be reached', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1716800000000));
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('XMLHttpRequest', undefined);
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // a test can leave the page, the next one is on it again
    window.dispatchEvent(new Event('pageshow'));
    Countly.halt();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    sessionStorage.clear();
  });

  it('a new request is stored without writing the requests that wait already; the heartbeat moves it to them', async () => {
    localStorage.setItem(KEY, JSON.stringify(waiting(200)));
    await start();
    expect(read(localStorage)).toHaveLength(200);
    const written = vi.spyOn(Storage.prototype, 'setItem');
    saveUser('a');
    saveUser('b');
    const longest = Math.max(...written.mock.calls.filter(([key]) => key === KEY).map(([, text]) => text.length));
    expect(longest).toBeLessThan(5000);
    expect(names(read(sessionStorage))).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(600);
    expect(names(read(sessionStorage))).toEqual([]);
    expect(names(read(localStorage)).slice(-3)).toEqual([199, 'a', 'b']);
    expect(read(localStorage)[0]).toMatchObject({ n: 0, events: '[{"key":"kept","count":1}]' });
  });

  it('keeps its requests in the tab when the shared storage is full', async () => {
    await start();
    localStorage.setItem('shared', '1');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, text) {
      if (key === KEY && this.getItem('shared') === '1') throw new DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, text);
    });
    saveUser('kept');
    await vi.advanceTimersByTimeAsync(600);
    expect(names(read(localStorage))).toEqual([]);
    expect(names(read(sessionStorage))).toContain('kept');
    window.dispatchEvent(new Event('pagehide'));
    expect(names(read(sessionStorage))).toContain('kept');
  });

  it('keeps its requests in the tab when the page loads while the shared storage is full, and leaves them there once it is not', async () => {
    localStorage.setItem(KEY, JSON.stringify(waiting(1)));
    localStorage.setItem('shared', '1');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, text) {
      if (this.getItem('shared') === '1') throw new DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, text);
    });
    await start();
    saveUser('kept');
    await vi.advanceTimersByTimeAsync(600);
    window.dispatchEvent(new Event('pagehide'));
    expect(names(read(sessionStorage)), 'with what an earlier page left').toEqual(expect.arrayContaining([0, 'kept']));
    localStorage.removeItem('shared');
    saveUser('later');
    await vi.advanceTimersByTimeAsync(600);
    window.dispatchEvent(new Event('pagehide'));
    expect(names(read(sessionStorage))).toEqual([]);
    expect(names(read(localStorage))).toEqual([0, 'kept', 'later']);
  });
});
