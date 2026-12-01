import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { location } from '../../../src/plugins/location/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';
import { metrics } from '../../../src/plugins/metrics/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

// The location plugin no longer sends standalone requests (the Countly server
// only evaluates a location param when it rides on a begin_session request, so
// standalone /i?country_code=… requests were ignored). Instead it reads the
// init config `location: { country, city, ip, latitude, longitude }` and exposes
// `beginSessionFields()`, which the sessions plugin merges into begin_session.
describe('location plugin — beginSessionFields()', () => {
  const fieldsFor = async (cfg) => {
    const client = createTestClient(cfg).use(location());
    await client.flush();
    return client.location.beginSessionFields();
  };

  it('returns the configured country/city/ip as wire fields', async () => {
    const fields = await fieldsFor({ location: { country: 'DE', city: 'Berlin', ip: '203.0.113.1' } });
    expect(fields).toEqual({ country_code: 'DE', city: 'Berlin', ip_address: '203.0.113.1' });
  });

  it('joins latitude+longitude into a single location wire field', async () => {
    const fields = await fieldsFor({ location: { latitude: 52.5, longitude: 13.4 } });
    expect(fields).toEqual({ location: '52.5,13.4' });
  });

  it('combines country/city/ip with GPS', async () => {
    const fields = await fieldsFor({ location: { country: 'DE', city: 'Berlin', ip: '1.2.3.4', latitude: 52.5, longitude: 13.4 } });
    expect(fields).toEqual({ country_code: 'DE', city: 'Berlin', ip_address: '1.2.3.4', location: '52.5,13.4' });
  });

  it('omits the GPS location field when only one coordinate is provided', async () => {
    const fields = await fieldsFor({ location: { latitude: 52.5 } }); // longitude missing
    expect(fields).toEqual({});
  });

  it('returns {} when no location is configured (consent granted)', async () => {
    const fields = await fieldsFor({});
    expect(fields).toEqual({});
  });

  it('adds configured values when consent is not required', async () => {
    // requireConsent defaults to false → consent.has() is always true → no erasure.
    const fields = await fieldsFor({ location: { country: 'TR' } });
    expect(fields).toEqual({ country_code: 'TR' });
  });

  it('adds configured values when location consent IS granted', async () => {
    const fields = await fieldsFor({ requireConsent: true, consent: ['location'], location: { country: 'DE' } });
    expect(fields).toEqual({ country_code: 'DE' });
  });

  it('returns location:"" when consent is enabled but location consent is not granted', async () => {
    const fields = await fieldsFor({ requireConsent: true, consent: [], location: { country: 'DE', city: 'Berlin' } });
    expect(fields).toEqual({ location: '' });
  });

  it('returns location:"" when the SBS lt flag is false (even with values configured)', async () => {
    const fields = await fieldsFor({ behaviorSettings: { c: { lt: false } }, location: { country: 'DE' } });
    expect(fields).toEqual({ location: '' });
  });

  it('returns location:"" when the SBS global tracking flag is false', async () => {
    const fields = await fieldsFor({ behaviorSettings: { c: { tracking: false } }, location: { country: 'DE' } });
    expect(fields).toEqual({ location: '' });
  });

  it('no longer exposes the standalone set/clear/disable methods', async () => {
    const client = createTestClient().use(location());
    await client.flush();
    expect(client.location.set).toBeUndefined();
    expect(client.location.clear).toBeUndefined();
    expect(client.location.disable).toBeUndefined();
  });
});

describe('location on begin_session (sessions integration)', () => {
  it('attaches configured location fields to the begin_session request', async () => {
    const client = createTestClient({ location: { country: 'DE', city: 'Berlin', ip: '1.2.3.4' } })
      .use(metrics()).use(sessions()).use(location());
    await client.flush();
    client.sessions.begin();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({
      begin_session: 1,
      country_code:  'DE',
      city:          'Berlin',
      ip_address:    '1.2.3.4',
    });
  });

  it('attaches location:"" to begin_session when consent is enabled but location is not granted', async () => {
    const client = createTestClient({ requireConsent: true, consent: ['sessions'], location: { country: 'DE' } })
      .use(metrics()).use(sessions()).use(location());
    await client.flush();
    client.sessions.begin();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.begin_session).toBe(1);
    expect(sent[0].payload.location).toBe('');
    expect(sent[0].payload.country_code).toBeUndefined();
  });

  it('does not attach any location fields when the location plugin is not composed', async () => {
    const client = createTestClient({ location: { country: 'DE', city: 'Berlin' } })
      .use(metrics()).use(sessions());
    await client.flush();
    client.sessions.begin();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.country_code).toBeUndefined();
    expect(sent[0].payload.location).toBeUndefined();
  });
});
