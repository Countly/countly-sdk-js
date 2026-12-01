import { vi } from 'vitest';

/**
 * Freezes Date.now() and the timer queue. Caller is responsible for restoring
 * via `vi.useRealTimers()` (already done by Vitest hooks).
 * @param {number} fixedMs
 */
export function freezeTime(fixedMs) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(fixedMs));
}
