import { describe, it, expect, vi, afterEach } from 'vitest';
import { createClient as createBrowserClient, events as browserEvents } from '../../../src/entries/browser.js';
import { createClient as createEdgeClient, events as edgeEvents } from '../../../src/entries/edge.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('createClient without a usable config (guide § Initialization: no public method throws)', () => {
  const entries = [
    ['browser', createBrowserClient, browserEvents],
    ['edge', createEdgeClient, edgeEvents],
  ];
  for (const [entry, create, events] of entries) {
    for (const input of [undefined, null, 'https://example.count.ly']) {
      it(`${entry} createClient(${JSON.stringify(input)}) returns a client that does not start`, async () => {
        vi.useFakeTimers();
        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"result":"Success"}', { status: 200 }));
        let client;
        expect(() => { client = create(input); }).not.toThrow();
        client.use(events());
        await vi.advanceTimersByTimeAsync(10);
        client.events.track({ key: 'ignored' });
        await vi.advanceTimersByTimeAsync(2000);
        expect(fetchSpy).not.toHaveBeenCalled();
        await client.destroy();
      });
    }
  }
});
