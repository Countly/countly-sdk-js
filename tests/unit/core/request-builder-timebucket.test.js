import { describe, it, expect } from 'vitest';
import { createRequestBuilder } from '../../../src/core/request-builder.js';

const cfg = { appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0', forcePost: true };
const ctx = { deviceId: () => 'd', queueSize: () => 0, serverLimits: () => ({ maxKeyLength: 128, maxValueSize: 200, maxSegmentationValues: 100 }) };

// A fixed historical instant: 2021-01-02 (Saturday) 03:00:00 local.
const HIST = new Date(2021, 0, 2, 3, 0, 0).getTime();
const expected = (() => { const d = new Date(HIST); return { hour: d.getHours(), dow: d.getDay(), tz: -d.getTimezoneOffset() }; })();

describe('time-bucketing from the record timestamp', () => {
  it('formatEvent derives hour/dow from an explicit event.timestamp; tz stays on the request', () => {
    const e = createRequestBuilder(cfg).formatEvent({ key: 'e', count: 1, timestamp: HIST }, ctx);
    expect(e.timestamp).toBe(HIST);
    expect({ hour: e.hour, dow: e.dow }).toEqual({ hour: expected.hour, dow: expected.dow });
    expect(e).not.toHaveProperty('tz');
  });

  it('build re-derives buckets when fields.timestamp is supplied', () => {
    const env = createRequestBuilder(cfg).build({ timestamp: HIST, some: 1 }, ctx);
    expect(env.payload.timestamp).toBe(HIST);
    expect({ hour: env.payload.hour, dow: env.payload.dow, tz: env.payload.tz }).toEqual(expected);
  });

  it('build preserves a caller-supplied hour/dow/tz over the derived value', () => {
    const env = createRequestBuilder(cfg).build({ timestamp: HIST, hour: 22 }, ctx);
    expect(env.payload.hour).toBe(22);
    expect(env.payload.dow).toBe(expected.dow);
  });

  it('live path (no explicit timestamp) still stamps current wall-clock buckets', () => {
    const env = createRequestBuilder(cfg).build({ some: 1 }, ctx);
    const now = new Date();
    expect(env.payload.dow).toBe(now.getDay());
    expect(env.payload.tz).toBe(-now.getTimezoneOffset());
  });

  it('treats a 10-digit (epoch-seconds) timestamp as seconds when bucketing', () => {
    const secs = Math.floor(HIST / 1000); // 10 digits
    const e = createRequestBuilder(cfg).formatEvent({ key: 'e', count: 1, timestamp: secs }, ctx);
    expect({ hour: e.hour, dow: e.dow }).toEqual({ hour: expected.hour, dow: expected.dow });
  });
});
