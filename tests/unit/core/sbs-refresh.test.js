import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';

const HOUR = 3600 * 1000;

const settingsServer = (c = {}) => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(req);
      if (req.payload && req.payload.method === 'sc') {
        return { ok: true, status: 200, body: JSON.stringify({ v: 2, t: 1, c }), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};
const fetches = (transport) => transport.sent.filter((r) => r.payload && r.payload.method === 'sc').length;

const setVisibility = (state) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  delete document.visibilityState;
});

describe('behavior settings fetch moments (guide § SDK Behavior Settings)', () => {
  it('a page that becomes visible again after scui hours fetches the settings', async () => {
    const transport = settingsServer();
    const client = createTestClient({ transport, disableSBSUpdates: false, testMode: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(fetches(transport)).toBe(1);

    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(10);
    expect(fetches(transport)).toBe(1);

    setVisibility('hidden');
    vi.setSystemTime(Date.now() + 5 * HOUR);
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(10);
    expect(fetches(transport)).toBe(2);
    await client.destroy();
  });

  it('a new scui restarts the fetch timer with the new interval', async () => {
    const transport = settingsServer({ scui: 1 });
    const client = createTestClient({ transport, disableSBSUpdates: false, testMode: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(fetches(transport)).toBe(1);
    await vi.advanceTimersByTimeAsync(HOUR + 10);
    expect(fetches(transport)).toBe(2);
    await client.destroy();
  });
});
