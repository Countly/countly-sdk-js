import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createBackoff } from '../../../src/core/backoff.js';
import { createHealthCheck } from '../../../src/core/health-check.js';

const baseCfg = { enabled: true, acceptedTimeoutMs: 10_000, queueFullnessRatio: 0.5, requestAgeHours: 24, pauseMs: 60_000 };
const maxQueueSize = 1000;

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => vi.useRealTimers());

describe('Backoff', () => {
  it('does not activate when responses are fast', () => {
    const b = createBackoff(baseCfg, () => maxQueueSize);
    b.recordResponseTime(1000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(b.isPaused()).toBe(false);
  });

  it('activates when slow response AND queue under half AND request young', () => {
    const b = createBackoff(baseCfg, () => maxQueueSize);
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(b.isPaused()).toBe(true);
  });

  it('does NOT activate when slow response BUT queue is half-full+', () => {
    const b = createBackoff(baseCfg, () => maxQueueSize);
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 600 });
    expect(b.isPaused()).toBe(false);
  });

  it('does NOT activate when slow response BUT request is stale', () => {
    const b = createBackoff(baseCfg, () => maxQueueSize);
    b.recordResponseTime(15_000);
    const aged = Date.now() - 25 * 3600 * 1000;
    b.check({ enqueuedAt: aged, queueLength: 100 });
    expect(b.isPaused()).toBe(false);
  });

  it('auto-resumes after pauseMs', () => {
    const b = createBackoff(baseCfg, () => maxQueueSize);
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(b.isPaused()).toBe(true);
    vi.advanceTimersByTime(60_001);
    expect(b.isPaused()).toBe(false);
  });

  it('disabled config never pauses', () => {
    const b = createBackoff({ ...baseCfg, enabled: false }, () => maxQueueSize);
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(b.isPaused()).toBe(false);
  });

  // Health-check wiring (SDK Dev Guide § Health Checks): when a check ACTIVATES
  // back-off it must tick `bom` via logBackoffRequest (incrementBackoff); a check
  // that does NOT back off ends the consecutive run via logConsecutiveBackoffRequest
  // (resetConsecutiveBackoff). Previously createBackoff ignored the health check,
  // so bom/cbom shipped 0 forever.
  it('ticks healthCheck bom on activation and resets the consecutive run on a non-backing-off check', () => {
    const hc = createHealthCheck();
    const b = createBackoff(baseCfg, () => maxQueueSize, undefined, hc);

    // slow + conditions met -> activate -> bom++/run++
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(hc.snapshot()).toMatchObject({ bom: 1, cbom: 1 });

    // pause elapses, then a FAST response -> no back-off -> the run resets
    vi.advanceTimersByTime(60_001);
    b.recordResponseTime(1000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(b.isPaused()).toBe(false);

    // a second isolated back-off -> bom:2 but cbom stays 1 (the fast check broke the run)
    b.recordResponseTime(15_000);
    b.check({ enqueuedAt: Date.now(), queueLength: 100 });
    expect(hc.snapshot()).toMatchObject({ bom: 2, cbom: 1 });
  });
});
