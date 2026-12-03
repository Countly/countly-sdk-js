import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { content } from '../../../src/plugins/browser/content/index.js';

const isContent = (r) => /\/o\/sdk\/content/.test(r.url);
const routed = () => {
  const sent = [];
  return {
    sent,
    async send(req) {
      sent.push(structuredClone(req));
      if (isContent(req)) return { ok: true, status: 200, body: '{"result":"No content block found!"}', durationMs: 0 };
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};
const verboseLines = () => {
  const lines = [];
  return { lines, logger: (message, level) => lines.push([level, message]), logLevel: 'verbose' };
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

describe('app calls without their feature\'s consent are ignored (guide § Conventions, Consent)', () => {
  it('a manual beginSession without the "sessions" consent is ignored with a log and not run later', async () => {
    const { lines, ...log } = verboseLines();
    const client = createTestClient({ requireConsent: true, ...log }).use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.sessions.begin();
    expect(lines.some(([level, message]) => level === 'verbose' && /beginSession, consent not given/.test(message))).toBe(true);
    client.giveConsent('sessions');
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.sessions.isActive()).toBe(false);
    expect(client.snapshotQueues().rq.filter((r) => r.payload.begin_session)).toEqual([]);
  });

  it('automatic session tracking still begins the session once the consent is given', async () => {
    const client = createTestClient({ requireConsent: true, manualSessionControl: false }).use(events()).use(sessions({ sessionCookie: false }));
    await client.ready;
    client.giveConsent('sessions');
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.sessions.isActive()).toBe(true);
  });

  it('enterContentZone without the "content" consent fetches nothing and enters the zone once the consent is given, as countly-sdk-js does', async () => {
    const { lines, ...log } = verboseLines();
    const transport = routed();
    const client = createTestClient({ requireConsent: true, transport, ...log }).use(events()).use(content());
    await client.ready;
    client.content.enterContentZone();
    expect(lines.some(([level, message]) => level === 'debug' && /enterContentZone, Content consent is not given, the zone is entered once it is/.test(message))).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(transport.sent.filter(isContent)).toEqual([]);
    client.giveConsent('content');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(transport.sent.filter(isContent).length).toBe(1);
  });

  it('the content zone the server asks for (ecz) is still entered once the consent is given', async () => {
    const transport = routed();
    const client = createTestClient({ requireConsent: true, transport, behaviorSettings: { c: { ecz: true } } }).use(events()).use(content());
    await client.ready;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(transport.sent.filter(isContent)).toEqual([]);
    client.giveConsent('content');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(transport.sent.filter(isContent).length).toBe(1);
  });
});
