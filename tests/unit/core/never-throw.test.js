import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { views } from '../../../src/plugins/views/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';
import { users } from '../../../src/plugins/users/index.js';
import { attribution } from '../../../src/plugins/attribution/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const circular = () => { const o = { a: 1 }; o.self = o; return o; };
const build = (logs = []) => createTestClient({
  testMode: true,
  logger: (msg, level) => logs.push([level, msg]),
  logLevel: 'verbose',
});

describe('public calls never throw on values JSON cannot encode', () => {
  it('recordEvent drops circular and BigInt segmentation values with a warning and keeps the rest', async () => {
    const logs = [];
    const client = build(logs).use(events());
    await client.ready;
    expect(() => client.events.track({ key: 'k', segmentation: { bad: circular(), big: 10n, ok: 'yes' } })).not.toThrow();
    const [ev] = client.snapshotQueues().eq;
    expect(ev.segmentation).toEqual({ ok: 'yes' });
    expect(logs.filter(([l, m]) => l === 'warn' && /bad|big/.test(m))).toHaveLength(2);
  });

  it('segmentation keeps strings, numbers, booleans and arrays of those only', async () => {
    const client = build().use(events());
    await client.ready;
    client.events.track({ key: 'k', segmentation: {
      s: 'x', n: 1.5, b: false, arr: ['a', 2, true],
      obj: { a: 1 }, mixed: ['a', { b: 1 }], fn: () => 1, nan: NaN, nul: null,
    } });
    expect(client.snapshotQueues().eq[0].segmentation).toEqual({ s: 'x', n: 1.5, b: false, arr: ['a', 2, true] });
  });

  it('view segmentation follows the same rule', async () => {
    const client = build().use(events()).use(views());
    await client.ready;
    expect(() => client.views.start('Home', { bad: circular(), ok: 1 })).not.toThrow();
    const open = client.snapshotQueues().eq.find((e) => e.key === '[CLY]_view');
    expect(open.segmentation.ok).toBe(1);
    expect('bad' in open.segmentation).toBe(false);
  });

  it('crash segmentation follows the same rule', async () => {
    const client = build().use(crashes());
    await client.ready;
    expect(() => client.crashes.report(new Error('x'), { bad: circular(), ok: 'y' }, { nonfatal: true })).not.toThrow();
    const crash = client.snapshotQueues().rq.map((e) => e.payload.crash).find(Boolean);
    expect(crash._custom).toEqual({ ok: 'y' });
  });

  it('a custom user property value that is not a string, number or boolean is ignored with a warning', async () => {
    const logs = [];
    const client = build(logs).use(events()).use(users());
    await client.ready;
    expect(() => client.users.setProperty('p', circular())).not.toThrow();
    expect(() => client.users.set({ name: 'N', custom: { bad: circular(), ok: 1 } })).not.toThrow();
    await client.users.save();
    const details = client.snapshotQueues().rq.map((e) => e.payload.user_details).filter(Boolean);
    expect(details).toEqual([{ name: 'N', custom: { ok: 1 } }]);
    expect(logs.filter(([l, m]) => l === 'warn' && /\[(p|bad)\]/.test(m))).toHaveLength(2);
  });

  it('recordDirectAttribution with a circular argument does not throw', async () => {
    const client = build().use(attribution());
    await client.ready;
    const data = circular();
    data.campaign_id = 'c1';
    expect(() => client.attribution.recordDirectAttribution(data)).not.toThrow();
  });
});

describe('a log listener that throws', () => {
  it('neither breaks init nor a public call, and the failure goes to the console', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let client;
    expect(() => {
      client = createTestClient({ testMode: true, logger: () => { throw new Error('listener boom'); } }).use(events());
    }).not.toThrow();
    await client.ready;
    expect(() => client.events.track({ key: 'still-works' })).not.toThrow();
    expect(client.snapshotQueues().eq.map((e) => e.key)).toEqual(['still-works']);
    expect(consoleError).toHaveBeenCalled();
  });
});
