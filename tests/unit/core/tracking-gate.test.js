import { describe, it, expect, vi } from 'vitest';
import { createTrackingGate } from '../../../src/core/tracking-gate.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';

const KEY = 'countly:APP:optout';

describe('tracking gate', () => {
  it('allows tracking by default', () => {
    const gate = createTrackingGate({ appKey: 'APP', storage: memoryStorage() });
    expect(gate.blocked()).toBe(false);
    expect(gate.isOptedOut()).toBe(false);
  });

  it('blocks when the visitor is ignored (bot / preview) and stays blocked through optIn', () => {
    const gate = createTrackingGate({ appKey: 'APP', storage: memoryStorage(), ignoreVisitor: true });
    expect(gate.blocked()).toBe(true);
    expect(gate.isOptedOut()).toBe(false);
    gate.optIn();
    expect(gate.blocked()).toBe(true);
  });

  it('optOut blocks and persists the flag; optIn unblocks and removes it', async () => {
    const storage = memoryStorage();
    const gate = createTrackingGate({ appKey: 'APP', storage });
    gate.optOut();
    expect(gate.blocked()).toBe(true);
    expect(gate.isOptedOut()).toBe(true);
    await Promise.resolve();
    expect(await storage.get(KEY)).toBe('true');
    gate.optIn();
    expect(gate.blocked()).toBe(false);
    await Promise.resolve();
    expect(await storage.get(KEY)).toBeNull();
  });

  it('starts opted out synchronously when initialOptOut is set', () => {
    const gate = createTrackingGate({ appKey: 'APP', storage: memoryStorage(), initialOptOut: true });
    expect(gate.blocked()).toBe(true);
    expect(gate.isOptedOut()).toBe(true);
  });

  it('rehydrate adopts a persisted opt-out', async () => {
    const storage = memoryStorage();
    await storage.set(KEY, 'true');
    const gate = createTrackingGate({ appKey: 'APP', storage });
    expect(gate.isOptedOut()).toBe(false);
    await gate.rehydrate();
    expect(gate.isOptedOut()).toBe(true);
    expect(gate.blocked()).toBe(true);
  });

  it('notifies onChange once per real transition', () => {
    const onChange = vi.fn();
    const gate = createTrackingGate({ appKey: 'APP', storage: memoryStorage(), onChange });
    gate.optIn();
    gate.optOut();
    gate.optOut();
    gate.optIn();
    expect(onChange.mock.calls).toEqual([[true], [false]]);
  });

  it('keeps the in-memory state when storage writes fail', async () => {
    const storage = {
      async get() { return null; },
      async set() { throw new Error('quota'); },
      async remove() { throw new Error('quota'); },
      async keys() { return []; },
    };
    const gate = createTrackingGate({ appKey: 'APP', storage });
    expect(() => gate.optOut()).not.toThrow();
    await Promise.resolve();
    expect(gate.isOptedOut()).toBe(true);
    expect(() => gate.optIn()).not.toThrow();
    expect(gate.isOptedOut()).toBe(false);
  });
});
