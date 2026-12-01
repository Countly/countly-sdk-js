import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

const settingsServer = (answers) => {
  const sent = [];
  let i = 0;
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (req.payload && req.payload.method === 'sc') {
        const answer = answers[Math.min(i++, answers.length - 1)];
        if (answer === 'fail') return { ok: false, status: 500, body: '', durationMs: 0 };
        return { ok: true, status: 200, body: JSON.stringify(answer), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};

const gather = (lg) => ({ v: 1, t: 1, c: {}, lg });

const build = (answers, extra = {}) => createTestClient({
  testMode: true,
  disableSBSUpdates: false,
  deviceId: 'gathered user',
  transport: settingsServer(answers),
  ...extra,
}).use(events());

const warn = (client, n) => {
  for (let i = 0; i < n; i++) client.events.track({ key: `k${i}`, count: 0 });
};

const recorded = (batch) => batch.l.filter((line) => line.m.startsWith('[Countly] [ModuleEvents] recordEvent')).length;

const batches = (client) => client.snapshotQueues().rq
  .filter((e) => e.payload.sdk_logs !== undefined)
  .map((e) => ({ deviceId: e.payload.device_id, ...JSON.parse(e.payload.sdk_logs) }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('log gathering (guide § Log Gathering)', () => {
  it('gathers the lines of the requested levels, also from before the answer, and queues full batches under the gather id', async () => {
    const client = build([gather({ e: true, i: 'g1', l: 'w', b: 10 })]);
    warn(client, 4);
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(client, 6);
    const [batch, ...rest] = batches(client);
    expect(rest).toHaveLength(0);
    expect(batch).toMatchObject({ deviceId: 'gathered user', i: 'g1', d: 0 });
    expect(batch.l).toHaveLength(10);
    expect(batch.l[0].m).toContain('test_mode');
    expect(batch.l.slice(1).every((line) => line.l === 'w' && line.m.startsWith('[Countly] [ModuleEvents] recordEvent,') && typeof line.t === 'number')).toBe(true);
  });

  it('gathers nothing without lg, after a failed fetch, with settings updates off, or without a gather id', async () => {
    const clients = [
      build([{ v: 1, t: 1, c: {} }]),
      build(['fail']),
      build([gather({ e: true, i: 'g1', l: 'w', b: 10 })], { disableSBSUpdates: true }),
      build([gather({ e: true, l: 'w', b: 10 })]),
    ];
    for (const client of clients) warn(client, 4);
    for (const client of clients) await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    for (const client of clients) warn(client, 20);
    await vi.advanceTimersByTimeAsync(61_000);
    for (const client of clients) expect(batches(client)).toEqual([]);
  });

  it('ignores a batch size outside 10 to 500 lines, using 100, and cuts lines longer than 4,096 characters', async () => {
    for (const b of [3, 600]) {
      const odd = build([gather({ e: true, i: 'g1', l: 'w', b })]);
      await odd.ready;
      await vi.advanceTimersByTimeAsync(10);
      warn(odd, 98);
      expect(batches(odd)).toEqual([]);
      warn(odd, 1);
      expect(batches(odd).map((batch) => batch.l.length)).toEqual([100]);
      expect(batches(odd)[0].l[0].m).toContain('test_mode');
    }

    const valid = build([gather({ e: true, i: 'g1', l: 'w', b: 10 })]);
    await valid.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(valid, 10);
    expect(batches(valid).map((batch) => batch.l.length)).toEqual([10]);

    const long = build([gather({ e: true, i: 'g2', l: 'e', b: 10 })]);
    await long.ready;
    await vi.advanceTimersByTimeAsync(10);
    long.changeServerUrl(`not a url ${'x'.repeat(5000)}`);
    await vi.advanceTimersByTimeAsync(61_000);
    const [batch] = batches(long);
    expect(batch.l[0].m).toHaveLength(4096);
  });

  it('sends what a partial batch holds after a minute', async () => {
    const client = build([gather({ e: true, i: 'g1', l: 'w', b: 100 })]);
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(client, 3);
    expect(batches(client)).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(batches(client).map(recorded)).toEqual([3]);
  });

  it('sends the held lines once under the gather id when the gather stops, and drops them when a new gather id arrives', async () => {
    const stopped = build([gather({ e: true, i: 'g1', l: 'w', b: 100 }), { v: 1, t: 1, c: {} }]);
    await stopped.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(stopped, 3);
    stopped.changeServerUrl('https://other.count.ly');
    await vi.advanceTimersByTimeAsync(10);
    warn(stopped, 5);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(batches(stopped).map((b) => [b.i, recorded(b)])).toEqual([['g1', 3]]);

    const replaced = build([gather({ e: true, i: 'g1', l: 'w', b: 100 }), gather({ e: true, i: 'g2', l: 'w', b: 100 })]);
    await replaced.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(replaced, 3);
    replaced.changeServerUrl('https://other.count.ly');
    await vi.advanceTimersByTimeAsync(10);
    warn(replaced, 2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(batches(replaced).map((b) => [b.i, recorded(b)])).toEqual([['g2', 2]]);
  });

  it('holds lines until their consent is given; lines of no feature need both events and users', async () => {
    const client = build([gather({ e: true, i: 'g1', l: 'ev', b: 100 })], { requireConsent: true });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(client, 2);
    client.changeServerUrl('not a url');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(batches(client)).toEqual([]);

    client.giveConsent(['events']);
    await vi.advanceTimersByTimeAsync(60_000);
    const first = batches(client);
    expect(first).toHaveLength(1);
    expect(first[0].l.map((line) => line.m)).toEqual([expect.stringMatching(/^\[Countly\] \[ModuleEvents\] recordEvent, consent not given/), expect.stringMatching(/^\[Countly\] \[ModuleEvents\] recordEvent, consent not given/)]);

    client.giveConsent(['users']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(batches(client)[1].l.some((line) => line.m.indexOf('changeServerUrl') !== -1)).toBe(true);
  });

  it('a change without merge sends the held lines under the previous ID and stops; a change with merge keeps gathering', async () => {
    const switched = build([gather({ e: true, i: 'g1', l: 'w', b: 100 })]);
    await switched.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(switched, 3);
    switched.changeDeviceID('next user', { merge: false });
    warn(switched, 4);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(batches(switched).map((b) => [b.deviceId, recorded(b)])).toEqual([['gathered user', 3]]);

    const merged = build([gather({ e: true, i: 'g1', l: 'w', b: 100 })]);
    await merged.ready;
    await vi.advanceTimersByTimeAsync(10);
    warn(merged, 3);
    merged.changeDeviceID('account', { merge: true });
    warn(merged, 4);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(batches(merged).map((b) => [b.deviceId, recorded(b)])).toEqual([['account', 7]]);
  });

  it('does not gather the lines written while an upload is built or sent', async () => {
    const client = build([gather({ e: true, i: 'g1', l: 'ewdv', b: 10 })], { testMode: false });
    await client.ready;
    await vi.advanceTimersByTimeAsync(10);
    const transport = client.config.transport;
    const uploads = () => transport.sent.filter((r) => r.payload && r.payload.sdk_logs !== undefined);
    warn(client, 10);
    await client.flush();
    await vi.advanceTimersByTimeAsync(61_000);
    await client.flush();
    const count = uploads().length;
    expect(count).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(130_000);
    await client.flush();
    expect(uploads()).toHaveLength(count);
  });
});
