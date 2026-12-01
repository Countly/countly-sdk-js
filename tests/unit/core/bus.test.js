import { describe, it, expect, vi } from 'vitest';
import { createBus } from '../../../src/core/bus.js';

describe('bus', () => {
  it('delivers emitted payload to all subscribers in registration order', () => {
    const bus = createBus();
    const a = vi.fn(), b = vi.fn();
    bus.on('e', a); bus.on('e', b);
    bus.emit('e', { x: 1 });
    expect(a).toHaveBeenCalledWith({ x: 1 });
    expect(b).toHaveBeenCalledWith({ x: 1 });
    expect(a.mock.invocationCallOrder[0]).toBeLessThan(b.mock.invocationCallOrder[0]);
  });

  it('off removes only the matching handler', () => {
    const bus = createBus();
    const a = vi.fn(), b = vi.fn();
    bus.on('e', a); bus.on('e', b);
    bus.off('e', a);
    bus.emit('e', 1);
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledWith(1);
  });

  it('once fires exactly once then auto-removes', () => {
    const bus = createBus();
    const a = vi.fn();
    bus.once('e', a);
    bus.emit('e', 1);
    bus.emit('e', 2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith(1);
  });

  it('clearAll removes every handler on every event', () => {
    const bus = createBus();
    const a = vi.fn(), b = vi.fn();
    bus.on('e1', a); bus.on('e2', b);
    bus.clearAll();
    bus.emit('e1', 1); bus.emit('e2', 2);
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
  });

  it('handler errors are caught and routed to optional onError', () => {
    const onError = vi.fn();
    const bus = createBus({ onError });
    const good = vi.fn();
    bus.on('e', () => { throw new Error('boom'); });
    bus.on('e', good);
    bus.emit('e', 1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(good).toHaveBeenCalledWith(1);   // subsequent handlers still fire
  });

  it('methods remain functional when detached from the bus instance', () => {
    const bus = createBus();
    const { on, once, off, emit, clearAll } = bus;
    const a = vi.fn();
    on('e', a);
    emit('e', 1);
    expect(a).toHaveBeenCalledWith(1);
    a.mockClear();
    once('e2', a);
    emit('e2', 2); emit('e2', 3);
    expect(a).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledWith(2);
    off('e', a);                                            // remove first handler too (covers off detach)
    clearAll();
    emit('e', 99); emit('e2', 99);
    expect(a).toHaveBeenCalledTimes(1);                     // no further calls
  });
});
