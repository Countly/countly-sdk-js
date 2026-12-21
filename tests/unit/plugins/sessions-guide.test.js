import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, fakeTransport, memoryStorage } from '../../../src/testing/index.js';
import { createClient as createBrowserClient } from '../../../src/entries/browser.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const kinds = (client) => client.snapshotQueues().rq.map((e) => {
  const p = e.payload;
  if (p.begin_session) return 'begin';
  if (p.end_session) return `end:${p.session_duration}`;
  if (p.session_duration !== undefined) return `update:${p.session_duration}`;
  return null;
}).filter(Boolean);

const manual = (cfg = {}, opts = {}) => createTestClient({ testMode: true, ...cfg }).use(metrics()).use(sessions(opts));
// A running client for the same app key is returned instead of a new one, so every test destroys its clients.
const liveClients = [];
const automatic = (cfg = {}, opts = {}) => {
  const client = createBrowserClient({
    appKey: 'AUTO', url: 'https://test.count.ly', transport: fakeTransport({ alwaysOk: true }),
    disableSBSUpdates: true, disableHeartbeat: true, testMode: true, ...cfg,
  }).use(metrics()).use(sessions(opts));
  liveClients.push(client);
  return client;
};
const started = async (client) => { await client.ready; await vi.advanceTimersByTimeAsync(10); return client; };
const warningsOf = (logs) => logs.filter(([level]) => level === 'warn').map(([, msg]) => msg);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); localStorage.clear(); });
afterEach(async () => {
  for (const client of liveClients.splice(0)) await client.destroy();
  vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear();
});

describe('manual session calls (guide § Sessions, beginSession / updateSession / endSession)', () => {
  it('calls in the wrong state are ignored with a warning', async () => {
    const logs = [];
    const client = await started(manual({ logger: (m, l) => logs.push([l, m]), logLevel: 'verbose' }));
    client.sessions.update();
    client.sessions.end();
    client.sessions.begin();
    client.sessions.begin();
    const warnings = warningsOf(logs);
    expect(warnings.filter((m) => /no session is running/.test(m))).toHaveLength(2);
    expect(warnings.filter((m) => /already running/.test(m))).toHaveLength(1);
    expect(kinds(client)).toEqual(['begin']);
  });

  it('an explicit end sends end_session even while the session cookie is live', async () => {
    const client = await started(manual({}, { sessionCookie: true }));
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(10_000);
    client.sessions.end();
    client.sessions.begin();
    expect(kinds(client)).toEqual(['begin', 'end:10', 'begin']);
  });

  it('a running session still ends when the server turns session tracking off, and updates stop', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { st: false } } }] });
    const client = createTestClient({ transport, disableSBSUpdates: false, testMode: true }).use(metrics()).use(sessions());
    client.sessions.begin();
    await client.ready;
    await vi.advanceTimersByTimeAsync(70_000);
    client.sessions.update();
    client.sessions.end();
    expect(kinds(client)).toEqual(['begin', 'end:70']);
  });

  it('removing the sessions consent ends the running session right away', async () => {
    const client = await started(manual({ requireConsent: true, consent: ['sessions'] }));
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(5_000);
    client.removeConsent('sessions');
    expect(kinds(client)).toEqual(['begin', 'end:5']);
  });

  it('a device ID change without merge begins no session for the new ID in manual mode', async () => {
    const client = await started(manual());
    client.sessions.begin();
    client.changeDeviceID('next-user');
    expect(kinds(client)).toEqual(['begin', 'end:0']);
  });

  it('the session cookie is on by default in browsers', async () => {
    const storage = memoryStorage();
    const client = await started(manual({ storage }));
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(10);
    expect(await storage.get('countly:TEST_KEY:cly_session')).not.toBeNull();
  });
});

describe('session time and inactivity (guide § Sessions, Browser SDKs)', () => {
  it('inactivity pauses the session time instead of ending the session; activity resumes it', async () => {
    const client = await started(manual({ manualSessionControlHybridMode: true }, { inactivityMin: 2 }));
    client.sessions.begin();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(kinds(client)).toEqual(['begin', 'update:61']);
    client.sessions.recordActivity();
    await vi.advanceTimersByTimeAsync(62_000);
    expect(kinds(client)).toEqual(['begin', 'update:61', 'update:120']);
  });
});

describe('automatic session tracking (guide § Sessions, Automatic Session Tracking)', () => {
  it('the browser entry begins a session at init', async () => {
    const client = await started(automatic());
    expect(kinds(client)).toEqual(['begin']);
  });

  it('the app\'s begin, update and end calls are ignored with a warning, so the automatic session goes on', async () => {
    const logs = [];
    const client = await started(automatic({ logger: (m, l) => logs.push([l, m]), logLevel: 'verbose' }));
    client.sessions.begin();
    client.sessions.update();
    client.sessions.end();
    expect(warningsOf(logs).filter((m) => /automatic session tracking/.test(m))).toHaveLength(3);
    expect(kinds(client)).toEqual(['begin']);
    expect(client.sessions.isActive()).toBe(true);
  });

  it('manualSessionControl leaves the sessions to the app', async () => {
    const client = await started(automatic({ manualSessionControl: true }));
    expect(kinds(client)).toEqual([]);
    client.sessions.begin();
    expect(kinds(client)).toEqual(['begin']);
  });

  it('page activity resumes the session time after inactivity', async () => {
    const client = await started(automatic({}, { inactivityMin: 2 }));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(kinds(client)).toEqual(['begin', 'update:61']);
    window.dispatchEvent(new Event('mousemove'));
    await vi.advanceTimersByTimeAsync(62_000);
    expect(kinds(client)).toEqual(['begin', 'update:61', 'update:120']);
  });

  it('a device ID change without merge ends the session and begins one for the new ID', async () => {
    const client = await started(automatic());
    client.changeDeviceID('next-user');
    expect(kinds(client)).toEqual(['begin', 'end:0', 'begin']);
  });

  it('the server setting ast turns automatic tracking on for an app with manual sessions', async () => {
    const client = await started(manual({ behaviorSettings: { c: { ast: true } } }));
    expect(kinds(client)).toEqual(['begin']);
  });

  it('ast turned on by a server answer while the page runs begins a session', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { ast: true } } }] });
    const client = await started(createTestClient({ transport, disableSBSUpdates: false, testMode: true }).use(metrics()).use(sessions()));
    expect(kinds(client)).toEqual(['begin']);
  });

  it('ast turned off by a server answer while the page runs ends the automatic session', async () => {
    const transport = fakeTransport({ responses: [{ status: 200, body: { v: 2, t: 1, c: { ast: false } } }] });
    const client = await started(automatic({ transport, disableSBSUpdates: false }));
    expect(kinds(client)).toEqual(['begin', 'end:0']);
  });

  it('the server setting ast off leaves the sessions to the app\'s own calls', async () => {
    const client = await started(automatic({ behaviorSettings: { c: { ast: false } } }));
    expect(kinds(client)).toEqual([]);
    client.sessions.begin();
    expect(kinds(client)).toEqual(['begin']);
  });
});

describe('legacy session calls', () => {
  const legacy = (init = {}) => {
    const buildClient = (cfg) => createTestClient(cfg).use(metrics()).use(sessions());
    const Countly = wireLegacyShim({ buildClient });
    Countly.noHeartBeat = true;
    const client = Countly.init({ app_key: 'K', url: 'https://t', test_mode: true, ...init });
    return { Countly, client };
  };

  it('end_session sends a real end_session while the session cookie is live', async () => {
    const { Countly, client } = legacy();
    await client.ready;
    Countly.begin_session();
    await vi.advanceTimersByTimeAsync(3_000);
    Countly.end_session();
    expect(kinds(client)).toEqual(['begin', 'end:3']);
  });

  it('after track_sessions, end_session is ignored with a warning and the session goes on', async () => {
    const logs = [];
    const { Countly, client } = legacy({ debug: true, log_listener: (m, l) => logs.push([l, m]) });
    await client.ready;
    Countly.track_sessions();
    await vi.advanceTimersByTimeAsync(3_000);
    Countly.end_session();
    expect(kinds(client)).toEqual(['begin']);
    expect(client.sessions.isActive()).toBe(true);
    expect(logs.some(([level, message]) => level === 'warning' && /endSession, automatic session tracking is on/.test(message))).toBe(true);
  });

  it('after track_sessions, a device ID change without merge begins a session for the new ID', async () => {
    const { Countly, client } = legacy();
    await client.ready;
    Countly.track_sessions();
    Countly.change_id('next-user');
    expect(kinds(client)).toEqual(['begin', 'end:0', 'begin']);
  });

  it('with the app\'s own begin_session, a device ID change without merge begins no session for the new ID', async () => {
    const { Countly, client } = legacy();
    await client.ready;
    Countly.begin_session();
    Countly.change_id('next-user');
    expect(kinds(client)).toEqual(['begin', 'end:0']);
  });

  it('the server setting ast starts automatic tracking as if track_sessions was called', async () => {
    const { client } = legacy({ behavior_settings: { c: { ast: true } } });
    await started(client);
    expect(kinds(client)).toEqual(['begin']);
  });
});
