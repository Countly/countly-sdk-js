import { describe, it, expect } from 'vitest';
import { isBot, DEFAULT_BOT_REGEX } from '../../../src/adapters/browser/bot-detect.js';

describe('isBot', () => {
  it('matches well-known bot user-agents (legacy searchBot list, case-sensitive)', () => {
    expect(isBot('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)')).toBe(true);
    expect(isBot('Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)')).toBe(true);
    expect(isBot('Mozilla/5.0 (Yahoo! Slurp; http://help.yahoo.com/help/us/ysearch/slurp)')).toBe(true);
    expect(isBot('AhrefsBot/7.0; +http://ahrefs.com/robot/')).toBe(true);
    expect(isBot('Mozilla/5.0 (Macintosh) HeadlessChrome/120.0.0.0 Safari/537.36')).toBe(true);
    expect(isBot('Mozilla/5.0 Chrome-Lighthouse')).toBe(true);
  });

  it('does NOT match tokens that were only in the old generic list', () => {
    // The legacy searchBot list has no standalone "crawler"/"facebookexternalhit"/
    // "Twitterbot"/"LinkedInBot" alternative.
    expect(isBot('facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)')).toBe(false);
    expect(isBot('Twitterbot/1.0')).toBe(false);
    expect(isBot('LinkedInBot/1.0 (compatible; Mozilla/5.0; +https://www.linkedin.com)')).toBe(false);
    expect(isBot('Mozilla/5.0 (compatible; SomeCrawler/1.0)')).toBe(false);
  });

  it('does not match a real browser user-agent', () => {
    expect(isBot('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')).toBe(false);
    expect(isBot('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe(false);
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')).toBe(false);
  });

  it('returns false on missing / empty / non-string UA', () => {
    expect(isBot(undefined)).toBe(false);
    expect(isBot(null)).toBe(false);
    expect(isBot('')).toBe(false);
    expect(isBot(12345)).toBe(false);
    expect(isBot({})).toBe(false);
  });

  it('honours a custom regex when supplied', () => {
    const customRegex = /MyMonitor\/\d+/i;
    expect(isBot('MyMonitor/1.0', customRegex)).toBe(true);
    expect(isBot('Googlebot', customRegex)).toBe(false);
  });

  it('falls back to the default regex when customRegex is not a RegExp', () => {
    // Defensive: a config typo like `botRegex: 'someString'` shouldn't crash —
    // we treat the bogus value as absent and use the default regex.
    expect(isBot('Googlebot', 'not a regex')).toBe(true);
    expect(isBot('Mozilla/5.0', 'not a regex')).toBe(false);
  });

  it('exports the verbatim legacy default regex constant (case-sensitive)', () => {
    expect(DEFAULT_BOT_REGEX).toBeInstanceOf(RegExp);
    // Legacy list is case-SENSITIVE — "Googlebot" matches, lowercase does not.
    expect(DEFAULT_BOT_REGEX.test('Googlebot')).toBe(true);
    expect(DEFAULT_BOT_REGEX.test('googlebot')).toBe(false);
  });
});
