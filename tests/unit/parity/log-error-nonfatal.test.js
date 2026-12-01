import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// Same shape as shim.test.js's buildCrashClient: the crashes plugin provides
// client.crashes, which both legacy log_error surfaces delegate to.
const buildClient = (init) => createTestClient(init).use(events()).use(crashes());

const crashRequests = (client) =>
  inspectRequests(client.config.transport).sent.filter((r) => r.payload && r.payload.crash);

// Legacy log_error → recordError(err,
// true, segments) — a manually logged error is a HANDLED
// exception and must ship _nonfatal: true on the crash wire. The crashes
// plugin's strict check (reportOpts.nonfatal === true) means the shim has to
// pass the literal boolean.
describe('legacy log_error ships _nonfatal: true', () => {
  it('Countly.log_error (global facade, shim.js:622) ships _nonfatal: true', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    await client.flush();
    Countly.log_error(new Error('handled'), { lib: 'x' });
    await client.flush();
    const sent = crashRequests(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._name).toBe('handled');
    expect(sent[0].payload.crash._nonfatal).toBe(true);
    // The legacy segments arg still rides along as _custom.
    expect(sent[0].payload.crash._custom).toEqual({ lib: 'x' });
    Countly.halt();
  });

  it('client.log_error (instance facade, shim.js:1209) ships _nonfatal: true', async () => {
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    await client.flush();
    client.log_error(new Error('instance-handled'));
    await client.flush();
    const sent = crashRequests(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._nonfatal).toBe(true);
    Countly.halt();
  });

  it('direct crashes.report through the shim-built client stays fatal by default', async () => {
    // Guard: the fix must live in the SHIM call sites, not flip the plugin
    // default — auto-handler reports (uncaught errors) must remain fatal.
    const Countly = wireLegacyShim({ buildClient });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    await client.flush();
    client.crashes.report(new Error('uncaught'));
    await client.flush();
    const sent = crashRequests(client);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.crash._nonfatal).toBe(false);
    Countly.halt();
  });
});
