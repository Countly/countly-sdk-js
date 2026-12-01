import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import * as browserEntry from '../../../src/entries/browser.js';
import * as edgeEntry from '../../../src/entries/edge.js';

// Bulk ingestion sends data on behalf of MANY device ids, which only makes
// sense server-side: `Bulk` never existed in countly-sdk-web and lives in
// countly-sdk-nodejs. It must therefore never be composed automatically on a
// browser client, and the legacy global must not expose it at all; the plugin
// itself stays importable for a caller that opts in deliberately.

beforeEach(() => { vi.useFakeTimers(); delete globalThis.Countly; });
afterEach(() => { vi.useRealTimers(); delete globalThis.Countly; });

describe('bulk is never auto-composed on a browser client', () => {
  it('the legacy global exposes no Bulk constructors', () => {
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient(init).use(events()) });
    Countly.noHeartBeat = true;
    expect(Countly.Bulk).toBeUndefined();
    expect(Countly.Bulk_User).toBeUndefined();
  });

  it('the real legacy entry registers no bulk plugin on its instances', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
    try {
      const { default: LegacyCountly } = await import('../../../src/legacy/index.js');
      const inst = LegacyCountly.init({
        app_key: 'BULK_KEY', url: 'https://try.count.ly', test_mode: true,
        disable_sdk_behavior_settings_updates: true,
      });
      expect(LegacyCountly.Bulk).toBeUndefined();
      expect(LegacyCountly.Bulk_User).toBeUndefined();
      expect(inst.has('bulk')).toBe(false);
      expect(inst.bulk).toBeUndefined();
      LegacyCountly.halt();
    } finally {
      globalThis.fetch = originalFetch;
      localStorage.clear();
    }
  });

  // The plugin skips per-feature consent and the server behaviour settings on
  // the assumption that a trusted server resolved consent for each device id,
  // which does not hold in a first-party page — so the browser entry must not
  // offer it at all, while edge keeps it.
  it('is exported by the edge entry but not the browser entry', () => {
    expect(typeof edgeEntry.bulk).toBe('function');
    expect(browserEntry.bulk).toBeUndefined();
    expect(Object.keys(browserEntry)).not.toContain('bulk');
  });

  it('a browser client composes no bulk namespace', () => {
    const client = browserEntry.createClient({
      appKey: 'K', url: 'https://t', botDetection: false,
      disableSBSUpdates: true, disableHealthCheck: true, heartbeatMs: 1_000_000,
    }).use(events());
    expect(client.has('bulk')).toBe(false);
    expect(client.bulk).toBeUndefined();
  });
});
