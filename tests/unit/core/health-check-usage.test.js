import { describe, it, expect } from 'vitest';
import { createHealthCheck } from '../../../src/core/health-check.js';
import { memoryStorage } from '../../../src/testing/index.js';

const KEY = 'countly:K:healthCheck';

describe('method usage and log codes in the health counters (guide § Health Checks)', () => {
  it('counts method usage per area and log codes, and reports both as {} when nothing was counted', () => {
    const hc = createHealthCheck();
    expect(hc.snapshot()).toMatchObject({ fu: {}, lc: {} });
    hc.recordUsage('sessions', 'begin:a');
    hc.recordUsage('sessions', 'begin:a');
    hc.recordUsage('views', 'start');
    hc.recordLogCode('w740');
    hc.recordLogCode('w740', 'sessions');
    expect(hc.snapshot()).toMatchObject({ fu: { sessions: { 'begin:a': 2 }, views: { start: 1 } }, lc: { w740: 2 } });
  });

  it('ignores empty areas, methods and codes', () => {
    const hc = createHealthCheck();
    hc.recordUsage('', 'begin');
    hc.recordUsage('sessions', '');
    hc.recordUsage(undefined, 'x');
    hc.recordLogCode('');
    hc.recordLogCode(undefined);
    expect(hc.snapshot()).toMatchObject({ fu: {}, lc: {} });
  });

  it('a count stops growing at 65535', () => {
    const hc = createHealthCheck();
    for (let i = 0; i < 65540; i++) {
      hc.recordUsage('events', 'record');
      hc.recordLogCode('w201');
    }
    expect(hc.snapshot()).toMatchObject({ fu: { events: { record: 65535 } }, lc: { w201: 65535 } });
  });

  it('while an area has no consent its usage and the codes it passes are not counted', () => {
    let allowed = false;
    const hc = createHealthCheck();
    hc.setAreaAllowed((area) => area !== 'events' || allowed);
    hc.recordUsage('events', 'record');
    hc.recordLogCode('w720', 'events');
    hc.recordLogCode('w310');
    hc.recordUsage('views', 'start');
    allowed = true;
    hc.recordUsage('events', 'record');
    expect(hc.snapshot()).toMatchObject({ fu: { events: { record: 1 }, views: { start: 1 } }, lc: { w310: 1 } });
  });

  it('a delivered report takes its counts away; what was counted meanwhile stays', async () => {
    const hc = createHealthCheck();
    hc.recordUsage('views', 'start');
    hc.recordUsage('views', 'stop');
    hc.recordLogCode('w730');
    const sent = hc.snapshot();
    hc.recordUsage('views', 'start');
    hc.recordLogCode('w731');
    await hc.clearSentValues(sent);
    expect(hc.snapshot()).toMatchObject({ fu: { views: { start: 1 } }, lc: { w731: 1 } });
  });

  it('usage and codes are stored as MU and LC and added back on the next start', async () => {
    const storage = memoryStorage();
    const first = createHealthCheck({ storage, key: KEY });
    first.recordUsage('crashes', 'record:a');
    first.recordLogCode('w202');
    await first.save();
    expect(JSON.parse(await storage.get(KEY))).toMatchObject({ MU: { crashes: { 'record:a': 1 } }, LC: { w202: 1 } });

    const next = createHealthCheck({ storage, key: KEY });
    next.recordUsage('crashes', 'record:a');
    await next.rehydrate();
    expect(next.snapshot()).toMatchObject({ fu: { crashes: { 'record:a': 2 } }, lc: { w202: 1 } });
  });

  it('stored entries of the wrong type are skipped, and stored counts are capped', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, JSON.stringify({ MU: { views: { start: 'x', stop: 70000 }, bad: 5 }, LC: { w201: -1, w202: 3, w203: 'y' } }));
    const hc = createHealthCheck({ storage, key: KEY });
    await hc.rehydrate();
    expect(hc.snapshot()).toMatchObject({ fu: { views: { stop: 65535 } }, lc: { w202: 3 } });
  });

  it('a stored state that is not valid JSON is cleared and counted as e503', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, '{not json');
    const hc = createHealthCheck({ storage, key: KEY });
    await hc.rehydrate();
    expect(await storage.get(KEY)).toBe('');
    expect(hc.snapshot()).toMatchObject({ lc: { e503: 1 } });
  });

  it('a backoff records w320, and also w321 while a run of backoffs is going on', () => {
    const hc = createHealthCheck();
    hc.incrementBackoff();
    hc.incrementBackoff();
    hc.resetConsecutiveBackoff();
    hc.incrementBackoff();
    expect(hc.snapshot()).toMatchObject({ bom: 3, cbom: 2, lc: { w320: 3, w321: 1 } });
  });

  it('reset empties the usage and the codes', () => {
    const hc = createHealthCheck();
    hc.recordUsage('views', 'start');
    hc.recordLogCode('w730');
    hc.reset();
    expect(hc.snapshot()).toMatchObject({ fu: {}, lc: {} });
  });
});
