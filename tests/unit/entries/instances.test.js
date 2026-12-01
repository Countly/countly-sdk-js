import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createClient } from '../../../src/entries/browser.js';
import { fakeTransport } from '../../../src/testing/fake-transport.js';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

const build = (extra = {}) => createClient({
  url: 'https://test.count.ly', transport: fakeTransport(),
  disableHeartbeat: true, disableSBSUpdates: true, disableHealthCheck: true, ...extra,
});

let created = [];
const track = (client) => { created.push(client); return client; };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); created = []; });
afterEach(async () => {
  for (const client of created) await client.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('instances of the browser entry (guide § Multi-Instance Support)', () => {
  it('a second client for the same app key and namespace is the running one, with a warning', async () => {
    const lines = [];
    const first = track(build({ appKey: 'INST_A', logger: (message, level) => lines.push([level, message]) }));
    await first.ready;
    const second = build({ appKey: 'INST_A' });
    expect(second).toBe(first);
    expect(lines.some(([level, message]) => level === 'warn' && /already running/.test(message))).toBe(true);
  });

  it('building the running client again with its plugins installs nothing twice', async () => {
    const first = track(build({ appKey: 'INST_D', testMode: true }).use(events()).use(sessions({ sessionCookie: false })));
    const again = build({ appKey: 'INST_D', testMode: true }).use(events()).use(sessions({ sessionCookie: false }));
    expect(again).toBe(first);
    await first.ready;
    await vi.advanceTimersByTimeAsync(10);
    expect(first.snapshotQueues().rq.filter((r) => r.payload.begin_session).length).toBe(1);
  });

  it('a different namespace makes a separate client', async () => {
    const first = track(build({ appKey: 'INST_B' }));
    const second = track(build({ appKey: 'INST_B', namespace: 'partner' }));
    expect(second).not.toBe(first);
  });

  it('after destroy, the same app key makes a new client', async () => {
    const first = build({ appKey: 'INST_C' });
    await first.ready;
    await first.destroy();
    const second = track(build({ appKey: 'INST_C' }));
    expect(second).not.toBe(first);
  });

  it('while several legacy instances run, their console lines name the instance', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient({ ...init, storage: memoryStorage() }) });
    const one = Countly.init({ app_key: 'LEG_ONE', url: 'https://test.count.ly', debug: true });
    await one.ready;
    const two = Countly.init({ app_key: 'LEG_TWO', url: 'https://test.count.ly', debug: true });
    await two.ready;
    info.mockClear();
    await one.flush();
    await two.flush();
    const lines = info.mock.calls.map((c) => c[0]);
    expect(lines.some((line) => line.includes('[LEG_ONE]'))).toBe(true);
    expect(lines.some((line) => line.includes('[LEG_TWO]'))).toBe(true);
    Countly.halt();
  });

  it('while several clients run, their console lines name the instance', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const one = track(build({ appKey: 'INST_ONE', enableConsoleLogging: true }));
    await one.ready;
    info.mockClear();
    await one.flush();
    expect(info.mock.calls.map((c) => c[0]).some((line) => line.includes('[INST_ONE]'))).toBe(false);
    const two = track(build({ appKey: 'INST_TWO', enableConsoleLogging: true }));
    await two.ready;
    info.mockClear();
    await one.flush();
    await two.flush();
    const lines = info.mock.calls.map((c) => c[0]);
    expect(lines.some((line) => line.includes('[INST_ONE]'))).toBe(true);
    expect(lines.some((line) => line.includes('[INST_TWO]'))).toBe(true);
  });
});
