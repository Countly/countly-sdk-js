import { describe, it, expect } from 'vitest';
import { createRequestBuilder } from '../../../src/core/request-builder.js';

const baseCfg = {
  appKey: 'K', url: 'https://t', sdkName: 'countly-sdk-javascript', sdkVersion: '26.6.0',
  appVersion: '4.5.6', forcePost: true, salt: undefined,
};

const buildCtx = (extra = {}) => ({
  deviceId: () => 'dev-1',
  queueSize: () => 0,
  serverLimits: () => ({
    maxKeyLength: 128, maxValueSize: 200, maxValueSizePicture: 4096,
    maxSegmentationValues: 100, maxBreadcrumbCount: 100,
    maxStackTraceLines: 30, maxStackTraceLineLength: 200,
  }),
  ...extra,
});

// numeric segmentation values must be coerced to string FIRST, then truncated
// only if the string form exceeds maxValueSize. A short number stays the
// ORIGINAL number; a long number becomes the truncated STRING.
describe('numeric segmentation coercion + truncation (truncateSingleValue parity)', () => {
  it('a number within maxValueSize stays the ORIGINAL number (typeof number)', () => {
    const b = createRequestBuilder(baseCfg);
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: { n: 12345 } }, buildCtx());
    expect(e.segmentation.n).toBe(12345);
    expect(typeof e.segmentation.n).toBe('number');
  });

  it('a large representable number with a short string form stays a number (no false coercion)', () => {
    const b = createRequestBuilder(baseCfg);
    // String(1e21) === '1e+21' (5 chars) < maxValueSize 200 -> stays a number.
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: { n: 1e21 } }, buildCtx());
    expect(e.segmentation.n).toBe(1e21);
    expect(typeof e.segmentation.n).toBe('number');
  });

  it('a numeric value is never cut, also when its string form is longer than maxValueSize (guide § SDK Internal Limits)', () => {
    const b = createRequestBuilder(baseCfg);
    // Shrink the limit so a modest integer overflows it: maxValueSize 3, value 1234567.
    const ctx = buildCtx({
      serverLimits: () => ({
        maxKeyLength: 128, maxValueSize: 3, maxValueSizePicture: 4096,
        maxSegmentationValues: 100, maxBreadcrumbCount: 100,
        maxStackTraceLines: 30, maxStackTraceLineLength: 200,
      }),
    });
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: { n: 1234567 } }, ctx);
    expect(e.segmentation.n).toBe(1234567);
  });

  it('a short numeric value under a small maxValueSize stays the original number', () => {
    const b = createRequestBuilder(baseCfg);
    const ctx = buildCtx({
      serverLimits: () => ({
        maxKeyLength: 128, maxValueSize: 3, maxValueSizePicture: 4096,
        maxSegmentationValues: 100, maxBreadcrumbCount: 100,
        maxStackTraceLines: 30, maxStackTraceLineLength: 200,
      }),
    });
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: { n: 42 } }, ctx);
    // String(42) === '42' (2 chars) <= 3 -> stays the number 42.
    expect(e.segmentation.n).toBe(42);
    expect(typeof e.segmentation.n).toBe('number');
  });
});

// two builds/events stamped within the same millisecond must receive strictly
// increasing timestamps from one shared module-level lastMsTs counter.
describe('per-ms unique timestamp guard (getMsTimestamp parity)', () => {
  it('two requests built in the same tick get strictly-increasing timestamps', () => {
    const b = createRequestBuilder(baseCfg);
    const e1 = b.build({}, buildCtx());
    const e2 = b.build({}, buildCtx());
    expect(e2.payload.timestamp).toBeGreaterThan(e1.payload.timestamp);
    // enqueuedAt mirrors payload.timestamp, so it must increase too.
    expect(e2.enqueuedAt).toBeGreaterThan(e1.enqueuedAt);
  });

  it('two events formatted in the same tick get strictly-increasing timestamps', () => {
    const b = createRequestBuilder(baseCfg);
    const e1 = b.formatEvent({ key: 'a' }, buildCtx());
    const e2 = b.formatEvent({ key: 'b' }, buildCtx());
    expect(e2.timestamp).toBeGreaterThan(e1.timestamp);
  });

  it('requests AND events share ONE monotonic counter (legacy single lastMsTs)', () => {
    const b = createRequestBuilder(baseCfg);
    const req   = b.build({}, buildCtx());
    const event = b.formatEvent({ key: 'a' }, buildCtx());
    // The event is stamped after the request in the same tick, so its
    // timestamp must be strictly greater (shared counter, not two clocks).
    expect(event.timestamp).toBeGreaterThan(req.payload.timestamp);
  });

  it('caller-supplied event.timestamp still wins over the guard', () => {
    const b = createRequestBuilder(baseCfg);
    const e = b.formatEvent({ key: 'a', timestamp: 12345 }, buildCtx());
    expect(e.timestamp).toBe(12345);
  });

  it('testModeTime still wins over the guard for the request timestamp', () => {
    const b = createRequestBuilder({ ...baseCfg, testModeTime: 999000 });
    const env = b.build({}, buildCtx());
    expect(env.payload.timestamp).toBe(999000);
    expect(env.enqueuedAt).toBe(999000);
  });
});
