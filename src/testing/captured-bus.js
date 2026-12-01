import { createBus } from '../core/bus.js';

/**
 * Returns a bus instance that also records every emit into `events` array
 * for after-the-fact assertion.
 */
export function capturedBus() {
  const events = [];
  const bus = createBus();
  const orig = bus.emit;
  bus.emit = (event, payload) => { events.push({ event, payload }); orig.call(bus, event, payload); };
  return { bus, events };
}
