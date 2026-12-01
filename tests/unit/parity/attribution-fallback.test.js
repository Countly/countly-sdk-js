import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests, memoryStorage } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { attribution } from '../../../src/plugins/attribution/index.js';
import {
  seedCampaignDataFromLegacy,
  captureCampaignUrlParamsSync,
} from '../../../src/legacy/legacy-migration.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('attribution plugin organic + stored fallbacks', () => {
  it('recordCampaign() with no args emits campaign_id="cly_organic" and omits campaign_user', async () => {
    const client = createTestClient().use(attribution());
    await client.flush();
    client.attribution.recordCampaign();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('cly_organic');
    expect(sent[0].payload.campaign_user).toBeUndefined();
  });

  it('recordDirectAttribution() with no args also falls back to "cly_organic"', async () => {
    const client = createTestClient().use(attribution());
    await client.flush();
    client.attribution.recordDirectAttribution();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('cly_organic');
  });

  it('missing campaign_id falls back to stored cmp_id (countly:<appKey>:cmp_id)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:cmp_id', 'STORED_CID');
    const client = createTestClient({ storage }).use(attribution());
    // flush yields a microtask so the plugin's async install-time rehydrate resolves.
    await client.flush();
    client.attribution.recordCampaign();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('STORED_CID');
  });

  it('missing campaign_user falls back to stored cmp_uid (countly:<appKey>:cmp_uid)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:cmp_id', 'STORED_CID');
    await storage.set('countly:TEST_KEY:cmp_uid', 'STORED_CUID');
    const client = createTestClient({ storage }).use(attribution());
    await client.flush();
    client.attribution.recordCampaign();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('STORED_CID');
    expect(sent[0].payload.campaign_user).toBe('STORED_CUID');
  });

  it('a call made right at init uses the stored campaign (guide § Attribution, browser SDKs)', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:cmp_id', 'STORED_CID');
    await storage.set('countly:TEST_KEY:cmp_uid', 'STORED_CUID');
    const client = createTestClient({ storage }).use(attribution());
    client.attribution.recordDirectAttribution();
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('STORED_CID');
    expect(sent[0].payload.campaign_user).toBe('STORED_CUID');
  });

  it('caller-supplied fields win over stored values and "cly_organic"', async () => {
    const storage = memoryStorage();
    await storage.set('countly:TEST_KEY:cmp_id', 'STORED_CID');
    await storage.set('countly:TEST_KEY:cmp_uid', 'STORED_CUID');
    const client = createTestClient({ storage }).use(attribution());
    await client.flush();
    client.attribution.recordCampaign({ campaign_id: 'C', campaign_user: 'U' });
    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.campaign_id).toBe('C');
    expect(sent[0].payload.campaign_user).toBe('U');
  });
});

describe('captureCampaignUrlParamsSync', () => {
  beforeEach(() => localStorage.clear());

  it('persists ?cly_id= / ?cly_uid= percent-decoded under countly:<appKey>:cmp_id/cmp_uid (countly-sdk-web 26.8.0 parity)', () => {
    captureCampaignUrlParamsSync('K', () => '?a=b&cly_id=CID%20x&cly_uid=CUID%3D1&c=d');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('CID x');
    expect(localStorage.getItem('countly:K:cmp_uid')).toBe('CUID=1');
  });

  it('accepts a string source and leaves keys untouched when the params are absent', () => {
    localStorage.setItem('countly:K:cmp_id', 'OLD');
    captureCampaignUrlParamsSync('K', '?utm_source=z');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('OLD');
    expect(localStorage.getItem('countly:K:cmp_uid')).toBe(null);
  });

  it('a fresh cly_id click overwrites a previously stored value', () => {
    localStorage.setItem('countly:K:cmp_id', 'OLD');
    captureCampaignUrlParamsSync('K', '?cly_id=NEW');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('NEW');
  });

  it('is a safe no-op for an empty/missing query or a throwing source', () => {
    expect(() => captureCampaignUrlParamsSync('K', '')).not.toThrow();
    expect(() => captureCampaignUrlParamsSync('K', () => { throw new Error('boom'); })).not.toThrow();
    expect(localStorage.getItem('countly:K:cmp_id')).toBe(null);
  });
});

describe('seedCampaignDataFromLegacy (one-time legacy-key seeding)', () => {
  beforeEach(() => localStorage.clear());

  it('seeds countly:<appKey>:cmp_id/cmp_uid from legacy <appKey>/cly_cmp_id/cly_cmp_uid (raw copy)', () => {
    localStorage.setItem('K/cly_cmp_id', 'legacyCID');
    localStorage.setItem('K/cly_cmp_uid', 'legacyCUID');
    seedCampaignDataFromLegacy('K');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('legacyCID');
    expect(localStorage.getItem('countly:K:cmp_uid')).toBe('legacyCUID');
  });

  it('seeds cmp_id even when the legacy cmp_uid key is absent', () => {
    localStorage.setItem('K/cly_cmp_id', 'legacyCID');
    seedCampaignDataFromLegacy('K');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('legacyCID');
    expect(localStorage.getItem('countly:K:cmp_uid')).toBe(null);
  });

  it('does nothing when the modern cmp_id key already exists (idempotent)', () => {
    localStorage.setItem('countly:K:cmp_id', 'modern');
    localStorage.setItem('K/cly_cmp_id', 'legacyCID');
    seedCampaignDataFromLegacy('K');
    expect(localStorage.getItem('countly:K:cmp_id')).toBe('modern');
  });

  it('leaves the legacy keys intact', () => {
    localStorage.setItem('K/cly_cmp_id', 'legacyCID');
    seedCampaignDataFromLegacy('K');
    expect(localStorage.getItem('K/cly_cmp_id')).toBe('legacyCID');
  });
});
