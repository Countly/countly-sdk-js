import { describe, it, expect, vi, afterEach } from 'vitest';
import { createClient, events } from '../../../src/entries/browser.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete document.visibilityState;
  delete document.prerendering;
  localStorage.clear();
});

const prerendering = (how) => {
  if (how === 'visibilityState') Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'prerender' });
  else Object.defineProperty(document, 'prerendering', { configurable: true, get: () => true });
};

const run = async (cfg) => {
  vi.useFakeTimers();
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"result":"Success"}', { status: 200 }));
  const client = createClient({ appKey: 'K', url: 'https://t.example', ...cfg }).use(events());
  await vi.advanceTimersByTimeAsync(10);
  client.events.track({ key: 'visit' });
  await vi.advanceTimersByTimeAsync(2000);
  const calls = fetchSpy.mock.calls.length;
  await client.destroy();
  return calls;
};

describe('prerendered pages (guide § Bot/Crawler Detection, Ignoring Visitors: ignore_prefetch)', () => {
  for (const how of ['visibilityState', 'prerendering']) {
    it(`a page the browser prerenders (${how}) creates no requests`, async () => {
      prerendering(how);
      expect(await run({})).toBe(0);
    });
  }

  it('with ignorePrefetch off, a prerendered page is tracked', async () => {
    prerendering('prerendering');
    expect(await run({ ignorePrefetch: false })).toBeGreaterThan(0);
  });

  it('a page that is not prerendered is tracked', async () => {
    expect(await run({})).toBeGreaterThan(0);
  });
});

describe('legacy ignore_prefetch', () => {
  it('maps to ignorePrefetch', () => {
    let seen;
    const Countly = wireLegacyShim({ buildClient: (init) => { seen = init; return { ready: Promise.resolve(), on() {}, config: {} }; } });
    Countly.noHeartBeat = true;
    Countly.init({ app_key: 'K', url: 'https://t.example', ignore_prefetch: false });
    expect(seen.ignorePrefetch).toBe(false);
    expect(seen).not.toHaveProperty('ignore_prefetch');
  });
});
