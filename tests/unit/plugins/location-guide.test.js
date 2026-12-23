import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { location } from '../../../src/plugins/location/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LOCATION_KEYS = ['country_code', 'city', 'location', 'ip_address'];

/** The session and location requests in the queue, in order. */
const requests = (client) => client.snapshotQueues().rq.map((env) => {
  const p = env.payload;
  const loc = {};
  for (const k of LOCATION_KEYS) if (p[k] !== undefined) loc[k] = p[k];
  if (p.begin_session) return ['begin', loc];
  if (p.end_session) return ['end'];
  if (!Object.keys(loc).length) return null;
  if (Object.keys(loc).length === 1 && loc.location === '') return ['erase'];
  return ['location', loc];
}).filter(Boolean);

/** A transport that answers behavior settings fetches with the given answers in turn. */
const settingsServer = (answers = []) => {
  let i = 0;
  return {
    async send(req) {
      if (req.payload && req.payload.method === 'sc') {
        const c = answers[Math.min(i++, answers.length - 1)] || {};
        return { ok: true, status: 200, body: JSON.stringify({ v: 2, t: 1, c }), durationMs: 0 };
      }
      return { ok: true, status: 200, body: '{"result":"Success"}', durationMs: 0 };
    },
    destroy() {},
  };
};

const build = (cfg = {}) => {
  const logs = [];
  const client = createTestClient({ testMode: true, manualSessionControl: true, logger: (msg, level) => logs.push([level, msg]), ...cfg })
    .use(sessions({ sessionCookie: false })).use(events()).use(location());
  return { client, logs };
};
const settle = () => vi.advanceTimersByTimeAsync(5);

describe('recording location: the guide\'s test scenarios (guide § Recording Location, Test scenarios)', () => {
  it('1) location set after init: a separate request, then every begin_session carries it', async () => {
    const { client } = build();
    await client.ready;
    client.sessions.begin();
    client.location.setLocation(null, null, '52.52001,13.40495', null);
    client.sessions.end();
    client.sessions.begin();
    client.sessions.end();
    expect(requests(client)).toEqual([
      ['begin', {}], ['location', { location: '52.52001,13.40495' }], ['end'], ['begin', { location: '52.52001,13.40495' }], ['end'],
    ]);
  });

  it('calls made right after the client was created reach the server once', async () => {
    const running = build({ location: { country: 'DE', city: 'Berlin' } }).client;
    running.sessions.begin();
    running.location.setLocation('US', 'New York', null, null);
    await running.ready;
    await settle();
    expect(requests(running)).toEqual([
      ['begin', { country_code: 'DE', city: 'Berlin' }], ['location', { country_code: 'US', city: 'New York' }],
    ]);
    const waiting = build().client;
    waiting.location.setLocation('FR', 'Paris', null, null);
    waiting.sessions.begin();
    await waiting.ready;
    await settle();
    expect(requests(waiting)).toEqual([['begin', { country_code: 'FR', city: 'Paris' }]]);
    const withoutSessions = build({ requireConsent: true }).client;
    withoutSessions.giveConsent(['location']);
    withoutSessions.location.disableLocation();
    await withoutSessions.ready;
    await settle();
    expect(requests(withoutSessions)).toEqual([['erase']]);
  });

  it('a consent removed before the SDK is ready clears the values, and they do not come back with the consent', async () => {
    const { client } = build({ location: { country: 'DE', city: 'Berlin' }, requireConsent: true });
    client.giveConsent(['sessions', 'location']);
    client.sessions.begin();
    client.removeConsent('location');
    client.giveConsent('location');
    await client.ready;
    await settle();
    expect(requests(client)).toEqual([['begin', { country_code: 'DE', city: 'Berlin' }], ['erase']]);
  });

  it('stored server settings that require consent leave the config values for the consent', async () => {
    const kept = new Map([['countly:TEST_KEY:sbs', JSON.stringify({ rawResponse: { v: 1, t: Date.now(), c: { cr: true } } })]]);
    const storage = {
      get: async (key) => (kept.has(key) ? kept.get(key) : null),
      set: async (key, value) => { kept.set(key, value); },
      remove: async (key) => { kept.delete(key); },
      keys: async () => [...kept.keys()],
    };
    const { client } = build({ location: { country: 'DE', city: 'Berlin' }, storage, disableSBSUpdates: true });
    await client.ready;
    await settle();
    expect(client.hasConsent('location'), 'before it is given').toBe(false);
    client.giveConsent(['sessions', 'location']);
    client.sessions.begin();
    await settle();
    expect(requests(client).filter(([kind]) => kind !== 'erase')).toEqual([['begin', { country_code: 'DE', city: 'Berlin' }]]);
  });

  it('a consent given before the SDK is ready still brings the config values, which begin_session could not carry', async () => {
    const { client } = build({ location: { country: 'DE', city: 'Berlin' }, requireConsent: true });
    client.giveConsent(['sessions']);
    client.sessions.begin();
    client.giveConsent(['location']);
    await client.ready;
    await settle();
    expect(requests(client)).toEqual([['begin', { location: '' }], ['location', { country_code: 'DE', city: 'Berlin' }]]);
  });

  it('2) location in the config and a later call: the call replaces every value', async () => {
    const { client } = build({ location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    client.sessions.begin();
    client.location.setLocation(null, null, '52.52001,13.40495', null);
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client)).toEqual([
      ['begin', { country_code: 'DE', city: 'Berlin' }], ['location', { location: '52.52001,13.40495' }], ['end'], ['begin', { location: '52.52001,13.40495' }],
    ]);
  });

  it('3) a call before the first begin_session waits for it; the IP address goes only with begin_session', async () => {
    const { client } = build({ location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    client.location.setLocation(null, null, '52.52001,13.40495', '203.0.113.7');
    client.sessions.begin();
    client.location.setLocation('FR', 'Paris', '48.85,2.35', null);
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client)).toEqual([
      ['begin', { location: '52.52001,13.40495', ip_address: '203.0.113.7' }],
      ['location', { country_code: 'FR', city: 'Paris', location: '48.85,2.35' }],
      ['end'],
      ['begin', { country_code: 'FR', city: 'Paris', location: '48.85,2.35' }],
    ]);
  });

  it('4) without sessions consent, location goes in separate requests, without the IP address', async () => {
    const { client } = build({ requireConsent: true, consent: ['location'], location: { country: 'DE', city: 'Berlin', ip: '203.0.113.7' } });
    await client.ready;
    await settle();
    client.location.setLocation(null, null, '52.52001,13.40495', null);
    expect(requests(client)).toEqual([
      ['location', { country_code: 'DE', city: 'Berlin' }], ['location', { location: '52.52001,13.40495' }],
    ]);
  });

  it('5) consent given after init: an erase request at the end of init, then begin_session with the values', async () => {
    const { client } = build({ requireConsent: true, manualSessionControl: false, location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    await settle();
    client.giveConsent(['location', 'sessions']);
    await settle();
    expect(requests(client)).toEqual([['erase'], ['begin', { country_code: 'DE', city: 'Berlin' }]]);
  });

  it('6) location turned off before consent stays off when the consent is given', async () => {
    const { client } = build({ requireConsent: true });
    await client.ready;
    await settle();
    const before = requests(client).length;
    client.location.disableLocation();
    client.giveConsent(['location', 'sessions']);
    await settle();
    client.sessions.begin();
    client.location.setLocation('DE', 'Berlin', null, null);
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client).slice(before)).toEqual([
      ['erase'], ['begin', { location: '' }], ['location', { country_code: 'DE', city: 'Berlin' }], ['end'], ['begin', { country_code: 'DE', city: 'Berlin' }],
    ]);
  });

  it('7) the server turning location tracking off clears the values and sends an erase request', async () => {
    const { client } = build({ disableSBSUpdates: false, transport: settingsServer([{}, { lt: false }, { lt: true }]), location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    await settle();
    client.sessions.begin();
    client.changeServerUrl('https://second.example');
    await settle();
    client.location.setLocation(null, null, '52.52001,13.40495', null);
    client.sessions.end();
    client.sessions.begin();
    client.changeServerUrl('https://third.example');
    await settle();
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client)).toEqual([
      ['begin', { country_code: 'DE', city: 'Berlin' }], ['erase'], ['end'], ['begin', { location: '' }], ['end'], ['begin', {}],
    ]);
  });

  it('8) the server turning location tracking on overrides disableLocation until the setting is gone', async () => {
    const { client } = build({ disableLocation: true, disableSBSUpdates: false, transport: settingsServer([{}, { lt: true }, {}]) });
    await client.ready;
    await settle();
    client.sessions.begin();
    client.changeServerUrl('https://second.example');
    await settle();
    client.sessions.end();
    client.sessions.begin();
    client.changeServerUrl('https://third.example');
    await settle();
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client)).toEqual([
      ['begin', { location: '' }], ['end'], ['begin', {}], ['erase'], ['end'], ['begin', { location: '' }],
    ]);
  });
});

describe('setLocation values (guide § Recording Location, setLocation)', () => {
  it('values in a wrong form are logged as a warning and not used', async () => {
    const { client, logs } = build();
    await client.ready;
    client.sessions.begin();
    client.location.setLocation('us', 'Springfield', 'north', '999.1.1.1');
    expect(requests(client)).toEqual([['begin', {}], ['location', { city: 'Springfield' }]]);
    const warnings = logs.filter(([level, msg]) => level === 'warn' && msg.startsWith('setLocation')).map(([, msg]) => msg).join('\n');
    expect(warnings).toMatch(/country/);
    expect(warnings).toMatch(/gps|coordinates/);
    expect(warnings).toMatch(/ip/i);
  });

  it('a city without a country code is used, with a warning', async () => {
    const { client, logs } = build();
    await client.ready;
    client.sessions.begin();
    client.location.setLocation(null, 'Berlin', null, null);
    expect(requests(client)).toEqual([['begin', {}], ['location', { city: 'Berlin' }]]);
    expect(logs.some(([level, msg]) => level === 'warn' && /together/.test(msg))).toBe(true);
  });

  it('a call without any value only clears the stored values', async () => {
    const { client } = build({ location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    client.location.setLocation();
    client.sessions.begin();
    expect(requests(client)).toEqual([['begin', {}]]);
  });
});

describe('location consent (guide § Recording Location, Consent)', () => {
  it('removing the consent clears the values and sends an erase request; begin_session then carries location=', async () => {
    const { client } = build({ requireConsent: true, consent: ['location', 'sessions'], location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    await settle();
    client.sessions.begin();
    client.removeConsent('location');
    await settle();
    client.giveConsent('location');
    await settle();
    client.sessions.end();
    client.sessions.begin();
    expect(requests(client)).toEqual([
      ['begin', { country_code: 'DE', city: 'Berlin' }], ['erase'], ['end'], ['begin', {}],
    ]);
  });

  it('a device ID change without merge clears the values without an erase request', async () => {
    const { client } = build({ requireConsent: true, consent: ['location', 'sessions'], location: { country: 'DE', city: 'Berlin' } });
    await client.ready;
    await settle();
    client.changeDeviceID('next user', { merge: false });
    client.giveConsent(['location', 'sessions']);
    await settle();
    client.sessions.begin();
    expect(requests(client).filter(([kind]) => kind !== 'end')).toEqual([['begin', {}]]);
  });
});
