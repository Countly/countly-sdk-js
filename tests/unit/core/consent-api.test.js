import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, memoryStorage } from '../../../src/testing/index.js';
import { ConsentFeature } from '../../../src/entries/browser.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

const linesOf = () => {
  const lines = [];
  return { lines, logger: (message, level) => lines.push([level, message]) };
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(1716800000000)); });
afterEach(() => { vi.useRealTimers(); });

describe('consent feature names (guide § User Consent, Exposing Available Features for Consent)', () => {
  it('the modern entries export the feature names as constants', () => {
    expect(ConsentFeature.SESSIONS).toBe('sessions');
    expect(ConsentFeature.REMOTE_CONFIG).toBe('remote-config');
    expect(ConsentFeature.STAR_RATING).toBe('star-rating');
    expect(ConsentFeature.METRICS).toBe('metrics');
  });

  it('the legacy global lists the feature names in Countly.features', () => {
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient({ ...init, storage: memoryStorage() }) });
    expect(Countly.features).toContain('sessions');
    expect(Countly.features).toContain('remote-config');
  });
});

describe('consent calls (guide § User Consent, Exposed Methods)', () => {
  it('giveAllConsents and removeAllConsents change every feature', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.giveAllConsents();
    expect(client.getConsent('events')).toBe(true);
    expect(client.getConsent('crashes')).toBe(true);
    client.removeAllConsents();
    expect(client.getConsent('events')).toBe(false);
  });

  it('setConsent gives or removes the listed features', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.setConsent(['events', 'views'], true);
    expect(client.hasConsent('views')).toBe(true);
    client.setConsent(['views'], false);
    expect(client.hasConsent('views')).toBe(false);
    expect(client.hasConsent('events')).toBe(true);
  });

  it('getConsent with a feature name returns its state; without one, the list', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.giveConsent('events');
    expect(client.getConsent('events')).toBe(true);
    expect(client.getConsent('views')).toBe(false);
    expect(client.getConsent()).toEqual(['events']);
  });

  it('a feature group is given, checked and removed as a whole', async () => {
    const client = createTestClient({ requireConsent: true });
    await client.ready;
    client.createFeatureGroup('activity', ['sessions', 'events', 'views']);
    client.setConsentFeatureGroup('activity', true);
    expect(client.getConsent('activity')).toBe(true);
    client.removeConsent('views');
    expect(client.getConsent('activity')).toBe(false);
    client.giveConsent('activity');
    expect(client.hasConsent('views')).toBe(true);
    client.setConsentFeatureGroup('activity', false);
    expect(client.getConsent()).toEqual([]);
  });

  it('checkAllConsents logs whether consent is required and the state of each feature', async () => {
    const { lines, logger } = linesOf();
    const client = createTestClient({ requireConsent: true, logger });
    await client.ready;
    client.giveConsent('events');
    client.checkAllConsents();
    const text = lines.filter(([, message]) => /checkAllConsents/.test(message)).map(([, m]) => m).join('\n');
    expect(text).toMatch(/required:\[true\]/);
    expect(text).toMatch(/events:\[true\]/);
    expect(text).toMatch(/views:\[false\]/);
  });

  it('a consent call that names no feature is ignored with a warning', async () => {
    const { lines, logger } = linesOf();
    const client = createTestClient({ requireConsent: true, logger });
    await client.ready;
    client.giveConsent([]);
    client.removeConsent();
    expect(lines.filter(([level, message]) => level === 'warn' && /no feature/.test(message)).length).toBe(2);
  });
});

describe('legacy consent groups (guide § User Consent, getConsent of a group)', () => {
  it('check_consent of a group is true only while every feature of it has consent', async () => {
    const Countly = wireLegacyShim({ buildClient: (init) => createTestClient({ ...init, storage: memoryStorage() }) });
    const instance = Countly.init({ app_key: 'LEGACY_GROUPS', url: 'https://test.count.ly', require_consent: true });
    await instance.ready;
    Countly.group_features({ activity: ['sessions', 'events'] });
    Countly.add_consent('activity');
    expect(Countly.check_consent('activity')).toBe(true);
    Countly.remove_consent('activity');
    expect(Countly.check_consent('activity')).toBe(false);
    Countly.add_consent('activity');
    Countly.remove_consent('events');
    expect(Countly.check_consent('activity')).toBe(false);
    Countly.halt();
  });
});
