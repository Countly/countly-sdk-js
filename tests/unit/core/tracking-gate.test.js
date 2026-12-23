import { describe, it, expect, vi } from 'vitest';
import { createTrackingGate } from '../../../src/core/tracking-gate.js';

describe('tracking gate', () => {
  it('allows tracking by default', () => {
    const gate = createTrackingGate({});
    expect(gate.blocked()).toBe(false);
    expect(gate.isOptedOut()).toBe(false);
  });

  it('blocks when the visitor is ignored (bot / preview) and stays blocked when an opt-out ends', () => {
    const gate = createTrackingGate({ ignoreVisitor: true, initialOptOut: true });
    expect(gate.blocked()).toBe(true);
    expect(gate.isIgnoredVisitor()).toBe(true);
    gate.setOptedOut(false);
    expect(gate.isOptedOut()).toBe(false);
    expect(gate.blocked()).toBe(true);
  });

  it('starts blocked with initialOptOut, until the opt-out ends', () => {
    const gate = createTrackingGate({ initialOptOut: true });
    expect([gate.blocked(), gate.isOptedOut()]).toEqual([true, true]);
    gate.setOptedOut(false);
    expect([gate.blocked(), gate.isOptedOut()]).toEqual([false, false]);
  });

  it('notifies onChange once per real transition', () => {
    const onChange = vi.fn();
    const gate = createTrackingGate({ onChange });
    for (const value of [false, true, true, false]) gate.setOptedOut(value);
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });
});
