import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { isBot, DEFAULT_BOT_REGEX } from '../../../src/adapters/browser/bot-detect.js';
import { createClient as createEntryClient, sessions, events } from '../../../src/entries/browser.js';
import { fakeTransport, inspectRequests } from '../../../src/testing/index.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import Countly from '../../../src/legacy/index.js';

// A running client for the same app key and namespace is returned instead of a new one,
// so every test destroys the clients it created.
const liveClients = [];
const createClient = (...args) => { const client = createEntryClient(...args); liveClients.push(client); return client; };
afterEach(async () => { for (const client of liveClients.splice(0)) await client.destroy(); });


// ── Part A: DEFAULT_BOT_REGEX is the VERBATIM legacy searchBot list ──────────
// Legacy — case-SENSITIVE, no /i flag. These are named bots from
// the legacy alternation that the OLD generic /i list could not match (and a
// case-sensitivity probe the old /i list got wrong).
describe('DEFAULT_BOT_REGEX legacy parity (verbatim)', () => {
  it('matches legacy-only named bots that the old generic list missed', () => {
    expect(isBot('AhrefsBot/7.0; +http://ahrefs.com/robot/')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; MJ12bot/v1.4.8; http://mj12bot.com/)')).toBe(true);
    expect(isBot('Mozilla/5.0 (Macintosh) HeadlessChrome/120.0.0.0 Safari/537.36')).toBe(true);
    expect(isBot('Mozilla/5.0 Chrome-Lighthouse')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; PingdomBot/1.0)')).toBe(true);
    expect(isBot('CountlySiteBot')).toBe(true);
  });

  it('is case-sensitive (legacy regex has no /i flag)', () => {
    // Lowercase "googlebot" must NOT match the legacy list (which has "Googlebot").
    expect(DEFAULT_BOT_REGEX.test('googlebot')).toBe(false);
    expect(DEFAULT_BOT_REGEX.test('Googlebot')).toBe(true);
  });

  it('does NOT match generic tokens that were only in the old list', () => {
    // The legacy list has no standalone "crawler"/"facebookexternalhit"/
    // "Twitterbot"/"LinkedInBot" alternative.
    expect(isBot('Mozilla/5.0 (compatible; SomeCrawler/1.0)')).toBe(false);
    expect(isBot('facebookexternalhit/1.1')).toBe(false);
    expect(isBot('Twitterbot/1.0')).toBe(false);
  });

  it('still matches a real browser UA as not-a-bot', () => {
    expect(isBot('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')).toBe(false);
  });
});

// ── Part B: browser entry does the DUAL UA + userAgentData check ─────────────
// A bot identity carried ONLY by navigator.userAgentData (empty userAgent)
// must still suppress tracking. Legacy tests BOTH strings.
describe('browser entry dual UA/userAgentData bot check', () => {
  const originalNavigator = globalThis.navigator;
  const setNavigator = (nav) => {
    Object.defineProperty(globalThis, 'navigator', {
      value: nav, configurable: true, writable: true,
    });
  };
  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
  });

  const baseCfg = (extra = {}) => ({
    appKey: 'K',
    url: 'https://t',
    storage: memoryStorage(),
    transport: fakeTransport({ alwaysOk: true }),
    heartbeatMs: 1_000_000,
    disableSBSUpdates: true,
    disableHealthCheck: true,
    ...extra,
  });

  it('bot identity in userAgentData only (empty userAgent) → zero sends', async () => {
    // currentUserAgentDataString() concatenates "<brand>:<version>... <platform>".
    // "HeadlessChrome" is a legacy searchBot token; put it in the brand.
    setNavigator({
      userAgent: '',
      userAgentData: {
        brands: [{ brand: 'HeadlessChrome', version: '120' }],
        mobile: false,
        platform: 'Linux',
      },
    });
    const client = createClient(baseCfg()).use(sessions()).use(events());
    await client.ready;
    client.sessions.begin();
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });

  it('non-bot userAgentData (empty userAgent) → tracking works', async () => {
    setNavigator({
      userAgent: '',
      userAgentData: {
        brands: [{ brand: 'Chromium', version: '120' }, { brand: 'Not=A?Brand', version: '24' }],
        mobile: false,
        platform: 'Windows',
      },
    });
    const client = createClient(baseCfg()).use(events());
    await client.ready;
    client.events.track({ key: 'click' });
    await client.flush();
    expect(inspectRequests(client.config.transport).sent.length).toBeGreaterThan(0);
  });
});

// ── Part C: legacy build runs bot detection + shim maps ignore_bots ──────────
describe('legacy shim ignore_bots → botDetection mapping + active detection', () => {
  let originalFetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"result":"Success"}' });
    localStorage.clear();
  });
  afterEach(async () => {
    try { await Countly.halt?.(); } catch { /* ignore */ }
    globalThis.fetch = originalFetch;
    localStorage.clear();
  });

  it('ignore_bots:false maps to botDetection:false on client.config', async () => {
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', ignore_bots: false, test_mode: true });
    await client.ready;
    expect(client.config.botDetection).toBe(false);
  });

  it('ignore_bots:true maps to botDetection:true (legacy default) on client.config', async () => {
    const client = Countly.init({ app_key: 'K', url: 'https://x.invalid', ignore_bots: true, test_mode: true });
    await client.ready;
    expect(client.config.botDetection).toBe(true);
  });

  it('legacy build with a bot UA suppresses tracking (ignoreVisitor wired in buildClient)', async () => {
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      configurable: true, writable: true,
    });
    try {
      const client = Countly.init({ app_key: 'K', url: 'https://x.invalid' });
      await client.ready;
      expect(client.config.ignoreVisitor).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    }
  });
});
