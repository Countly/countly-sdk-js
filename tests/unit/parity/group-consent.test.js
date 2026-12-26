import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wireLegacyShim } from '../../../src/legacy/shim.js';
import { createTestClient } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const boot = (initExtra = {}) => {
  const Countly = wireLegacyShim({
    buildClient: (init) => createTestClient(init).use(events()),
  });
  const client = Countly.init({ app_key: 'K', url: 'https://t', require_consent: true, ...initExtra });
  return { Countly, client };
};

describe('consent groups queryable via check_consent', () => {
  it('check_consent(group) is false after group_features, true after add_consent(group); members granted', () => {
    const { Countly } = boot();
    Countly.group_features({ activity: ['sessions', 'events', 'views'] });
    expect(Countly.check_consent('activity')).toBe(false);

    Countly.add_consent('activity');
    expect(Countly.check_consent('activity')).toBe(true);
    expect(Countly.check_consent('sessions')).toBe(true);
    expect(Countly.check_consent('events')).toBe(true);
    expect(Countly.check_consent('views')).toBe(true);
    expect(Countly.check_consent('crashes')).toBe(false);
  });

  it('remove_consent(group) removes the members, and the group reports no consent (guide § User Consent, getConsent)', () => {
    const { Countly } = boot();
    Countly.group_features({ activity: ['sessions', 'events'] });
    Countly.add_consent('activity');
    Countly.remove_consent('activity');

    expect(Countly.check_consent('sessions')).toBe(false);
    expect(Countly.check_consent('events')).toBe(false);
    expect(Countly.check_consent('activity')).toBe(false);
  });

  it('require_consent:false → check_consent(group) is true regardless', () => {
    const { Countly } = boot({ require_consent: false });
    Countly.group_features({ activity: ['sessions'] });
    expect(Countly.check_consent('activity')).toBe(true);    // never added — still true
  });

  it('string-valued group registers as a one-feature group; reserved names are not overwritten', () => {
    const { Countly } = boot();
    Countly.group_features({ solo: 'events' });
    Countly.add_consent('solo');
    expect(Countly.check_consent('solo')).toBe(true);
    expect(Countly.check_consent('events')).toBe(true);

    // Re-registering 'solo' must not overwrite (and must keep its optin).
    Countly.group_features({ solo: ['views'] });
    Countly.add_consent('solo');
    expect(Countly.check_consent('views')).toBe(false);      // new member list ignored
  });

  it('unknown names stay false under require_consent', () => {
    const { Countly } = boot();
    expect(Countly.check_consent('no-such-thing')).toBe(false);
  });

  it('mixed array input: add_consent([group, coreFeature]) flips both', () => {
    const { Countly } = boot();
    Countly.group_features({ interaction: ['clicks', 'forms'] });
    Countly.add_consent(['interaction', 'crashes']);
    expect(Countly.check_consent('interaction')).toBe(true);
    expect(Countly.check_consent('clicks')).toBe(true);
    expect(Countly.check_consent('forms')).toBe(true);
    expect(Countly.check_consent('crashes')).toBe(true);
  });

  it('nested groups expand recursively and flip nested optin (legacy add_consent recursion)', () => {
    const { Countly } = boot();
    Countly.group_features({ inner: ['events', 'views'] });
    Countly.group_features({ outer: ['inner', 'crashes'] });
    Countly.add_consent('outer');

    expect(Countly.check_consent('outer')).toBe(true);
    expect(Countly.check_consent('inner')).toBe(true);   // nested group optin flipped
    expect(Countly.check_consent('events')).toBe(true);  // nested members granted
    expect(Countly.check_consent('views')).toBe(true);
    expect(Countly.check_consent('crashes')).toBe(true);
  });

  it('a group has consent when every known feature in it has, also through other groups; a name that is no feature does not count', () => {
    const { Countly } = boot();
    const groups = { all: ['activity', 'interaction'], activity: ['sessions', 'events'], interaction: 'clicks', mixed: ['views', 'not_a_feature'] };
    const given = () => Object.keys(groups).filter((group) => Countly.check_consent(group));
    Countly.group_features(groups);
    expect(given()).toEqual([]);
    Countly.add_consent('activity');
    expect(given()).toEqual(['activity']);
    Countly.add_consent(['clicks', 'views']);
    expect(given()).toEqual(['all', 'activity', 'interaction', 'mixed']);
    Countly.remove_consent('all');
    expect(given()).toEqual(['mixed']);
  });

  it('groups without a feature, such as two that contain only each other, never have consent', () => {
    const { Countly } = boot();
    Countly.group_features({ one: ['two'], two: ['one'], typo: ['evnets'] });
    Countly.add_consent(['one', 'typo']);
    expect(['one', 'two', 'typo'].map((group) => Countly.check_consent(group))).toEqual([false, false, false]);
  });

  it('the core knows a group that is listed before the groups in it', () => {
    const { Countly, client } = boot();
    Countly.group_features({ most: ['activity', 'crashes'], activity: ['sessions', 'events'] });
    client.setConsentFeatureGroup('most', true);
    expect(['sessions', 'events', 'crashes'].map((name) => Countly.check_consent(name))).toEqual([true, true, true]);
  });
});
