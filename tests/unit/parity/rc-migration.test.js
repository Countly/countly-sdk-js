import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { seedModernRemoteConfigFromLegacy } from '../../../src/legacy/legacy-migration.js';
import Countly from '../../../src/legacy/index.js';

const APP = 'RC_SEED_KEY';
const modernKey = `countly:${APP}:remote-config`;
const legacyKey = `${APP}/cly_remote_configs`;

beforeEach(() => { localStorage.clear(); });
afterEach(async () => {
  try { await Countly.halt?.(); } catch { /* ignore */ }
  localStorage.clear();
});

describe('RC storage migration (legacy cly_remote_configs seed)', () => {
  it('seeds the modern key from the legacy key; legacy key left intact', () => {
    localStorage.setItem(legacyKey, JSON.stringify({ foo: 'bar', n: 42 }));
    seedModernRemoteConfigFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey))).toEqual({ foo: { v: 'bar', c: 1 }, n: { v: 42, c: 1 } });
    expect(localStorage.getItem(legacyKey)).not.toBeNull();
  });

  it('no-op when the modern key already exists (modern wins)', () => {
    localStorage.setItem(modernKey, JSON.stringify({ kept: true }));
    localStorage.setItem(legacyKey, JSON.stringify({ foo: 'bar' }));
    seedModernRemoteConfigFromLegacy(APP);
    expect(JSON.parse(localStorage.getItem(modernKey))).toEqual({ kept: true });
  });

  it('no-op when the legacy key is absent or empty', () => {
    seedModernRemoteConfigFromLegacy(APP);
    expect(localStorage.getItem(modernKey)).toBeNull();
    localStorage.setItem(legacyKey, '');
    seedModernRemoteConfigFromLegacy(APP);
    expect(localStorage.getItem(modernKey)).toBeNull();
  });

  it('corrupt / non-object legacy values are ignored', () => {
    for (const bad of ['not-json{', '"a-string"', '[1,2]', 'null']) {
      localStorage.clear();
      localStorage.setItem(legacyKey, bad);
      seedModernRemoteConfigFromLegacy(APP);
      expect(localStorage.getItem(modernKey)).toBeNull();
    }
  });

  it('full stack: Countly.init adopts the seeded values into remoteConfig', async () => {
    localStorage.setItem(legacyKey, JSON.stringify({ theme: 'dark' }));
    const client = Countly.init({
      app_key: APP,
      url: 'https://try.count.ly',
      disable_sdk_behavior_settings_updates: true,
      fake_request_handler: () => ({ status: 200, responseText: '{"result":"Success"}' }),
    });
    await client.ready;
    await client.flush();   // give the RC plugin's async rehydrate a tick
    expect(client.remoteConfig.getAll()).toEqual({ theme: 'dark' });
  });
});
