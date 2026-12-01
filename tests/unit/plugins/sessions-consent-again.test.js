import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const sessionRequests = (client) => client.snapshotQueues().rq
  .map((env) => (env.payload.begin_session ? 'begin' : env.payload.end_session ? 'end' : null))
  .filter(Boolean);

/**
 * Remove and give back the "sessions" consent.
 * @param {boolean} manualSessionControl
 */
const removeAndGiveAgain = async (manualSessionControl, rounds = 1) => {
  const client = createTestClient({ testMode: true, requireConsent: true, consent: ['sessions'], manualSessionControl })
    .use(sessions({ sessionCookie: false }))
    .use(events());
  await client.ready;
  if (manualSessionControl) client.sessions.begin();
  await vi.advanceTimersByTimeAsync(5);
  for (let i = 0; i < rounds; i++) {
    client.removeConsent('sessions');
    await vi.advanceTimersByTimeAsync(5);
    client.giveConsent('sessions');
    await vi.advanceTimersByTimeAsync(5);
  }
  const result = sessionRequests(client);
  await client.destroy();
  return result;
};

describe('sessions consent given again (guide § Sessions, Consent)', () => {
  it('with automatic session tracking, a new session begins', async () => {
    expect(await removeAndGiveAgain(false)).toEqual(['begin', 'end', 'begin']);
  });

  it('with automatic session tracking, every round of removing and giving begins a new session', async () => {
    expect(await removeAndGiveAgain(false, 2)).toEqual(['begin', 'end', 'begin', 'end', 'begin']);
  });

  it('with manual session control, the app begins the next session itself', async () => {
    expect(await removeAndGiveAgain(true)).toEqual(['begin', 'end']);
  });
});
