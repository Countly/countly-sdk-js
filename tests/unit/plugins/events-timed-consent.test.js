import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('timed events and consent (guide § Events, Consent: timed events depend on the "events" consent)', () => {
  it('startEvent without the "events" consent is ignored with a log', async () => {
    const lines = [];
    const client = createTestClient({ requireConsent: true, logLevel: 'verbose', logger: (message, level) => lines.push([level, message]) }).use(events());
    await client.ready;
    client.events.startEvent('checkout');
    expect(client.events._hasTimer('checkout')).toBe(false);
    expect(lines.some(([level, message]) => level === 'verbose' && /startEvent, consent not given/.test(message))).toBe(true);
  });

  it('startEvent works once the consent is given', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.ready;
    client.giveConsent('events');
    client.events.startEvent('checkout');
    expect(client.events._hasTimer('checkout')).toBe(true);
  });

  it('a timer of an internal event follows the consent of its feature', async () => {
    const client = createTestClient({ requireConsent: true }).use(events());
    await client.ready;
    client.giveConsent('views');
    client.events.startEvent('[CLY]_view');
    expect(client.events._hasTimer('[CLY]_view')).toBe(true);
  });
});
