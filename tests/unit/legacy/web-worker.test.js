import { describe, it, expect, vi, afterEach } from 'vitest';
import Countly from '../../../src/legacy/index.js';

const begun = () => Countly._internals.getLocalQueues().requestQ.filter((request) => request.begin_session).length;

afterEach(() => {
  vi.unstubAllGlobals();
  Countly.halt();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the classic SDK in a web worker', () => {
  it('begins a session with begin_session only, as the page that made the worker tracks the visit', async () => {
    await Countly.init({ app_key: 'WORKER_KEY', url: 'https://try.count.ly', test_mode: true }).ready;
    vi.stubGlobal('window', undefined);
    Countly.track_sessions();
    expect(begun()).toBe(0);
    Countly.begin_session();
    expect(begun()).toBe(1);
  });
});
