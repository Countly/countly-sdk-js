import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Countly from '../../../src/legacy/index.js';

function makeFetchStub() {
  return vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
}

describe('legacy debug → enableConsoleLogging mapping', () => {
  let originalFetch;
  beforeEach(() => { originalFetch = globalThis.fetch; globalThis.fetch = makeFetchStub(); localStorage.clear(); });
  afterEach(async () => { try { await Countly.halt?.(); } catch { /* ignore */ } globalThis.fetch = originalFetch; localStorage.clear(); });

  it('debug:true → enableConsoleLogging:true + logLevel:"verbose"', async () => {
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', debug: true, test_mode: true });
    await client.ready;
    expect(client.config.enableConsoleLogging).toBe(true);
    expect(client.config.logLevel).toBe('verbose');
  });

  it('debug:false → enableConsoleLogging:false (silent)', async () => {
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', debug: false, test_mode: true });
    await client.ready;
    expect(client.config.enableConsoleLogging).toBe(false);
  });

  it('debug unset → enableConsoleLogging:false (silent default)', async () => {
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', test_mode: true });
    await client.ready;
    expect(client.config.enableConsoleLogging).toBe(false);
  });
});
