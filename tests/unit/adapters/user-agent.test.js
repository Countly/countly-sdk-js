import { describe, it, expect } from 'vitest';
import {
  currentUserAgentString,
  currentUserAgentDataString,
  userAgentDeviceDetection,
  userAgentSearchBotDetection,
  parseWindowsVersionFromPlatformVersion,
  getUserAgentClientHints,
} from '../../../src/adapters/browser/user-agent.js';

describe('currentUserAgentString', () => {
  it('returns the override verbatim when provided', () => {
    expect(currentUserAgentString('123')).toBe('123');
  });
});

describe('currentUserAgentDataString', () => {
  it('returns the override verbatim when provided', () => {
    expect(currentUserAgentDataString('123')).toBe('123');
  });
});

describe('userAgentDeviceDetection', () => {
  it('defaults to desktop for an unrecognised UA', () => {
    expect(userAgentDeviceDetection('123')).toBe('desktop');
  });

  it('detects phones', () => {
    expect(userAgentDeviceDetection('mobile')).toBe('phone');
    expect(userAgentDeviceDetection('iPhone')).toBe('phone');
  });

  it('detects tablets', () => {
    expect(userAgentDeviceDetection('tablet')).toBe('tablet');
    expect(userAgentDeviceDetection('iPad')).toBe('tablet');
  });
});

describe('userAgentSearchBotDetection', () => {
  it('matches the legacy search-bot regex', () => {
    expect(userAgentSearchBotDetection('')).toBe(false);
    expect(userAgentSearchBotDetection('123')).toBe(false);
    expect(userAgentSearchBotDetection('Googlebot')).toBe(true);
    expect(userAgentSearchBotDetection('Google')).toBe(false);
    expect(userAgentSearchBotDetection('HeadlessChrome')).toBe(true);
    expect(userAgentSearchBotDetection('Chrome-Lighthouse')).toBe(true);
    expect(userAgentSearchBotDetection('Lighthouse')).toBe(true);
  });
});

describe('parseWindowsVersionFromPlatformVersion', () => {
  it('maps major >= 13 to Windows 11', () => {
    expect(parseWindowsVersionFromPlatformVersion('13.0.0')).toBe('11');
    expect(parseWindowsVersionFromPlatformVersion('14.0.0')).toBe('11');
  });

  it('maps 1 <= major < 13 to Windows 10', () => {
    expect(parseWindowsVersionFromPlatformVersion('12.0.0')).toBe('10');
    expect(parseWindowsVersionFromPlatformVersion('1.0.0')).toBe('10');
  });

  it('returns null for invalid or empty input', () => {
    expect(parseWindowsVersionFromPlatformVersion('invalid')).toBe(null);
    expect(parseWindowsVersionFromPlatformVersion('')).toBe(null);
    expect(parseWindowsVersionFromPlatformVersion(null)).toBe(null);
    expect(parseWindowsVersionFromPlatformVersion(undefined)).toBe(null);
  });
});

describe('getUserAgentClientHints', () => {
  it('resolves null when no userAgentData is available', async () => {
    await expect(getUserAgentClientHints(null)).resolves.toBe(null);
    await expect(getUserAgentClientHints({})).resolves.toBe(null);
  });

  it('picks the Google Chrome brand and parses windowsVersion', async () => {
    const uaData = {
      platform: 'Windows',
      brands: [{ brand: 'Chromium', version: '120' }, { brand: 'Google Chrome', version: '120' }],
      getHighEntropyValues: () => Promise.resolve({
        platform: 'Windows',
        platformVersion: '14.0.0',
        fullVersionList: [
          { brand: 'Chromium', version: '120.0.0.0' },
          { brand: 'Google Chrome', version: '120.0.6099.216' },
        ],
      }),
    };
    const hints = await getUserAgentClientHints(uaData);
    expect(hints.browserName).toBe('Google Chrome');
    expect(hints.browserVersion).toBe('120.0.6099.216');
    expect(hints.windowsVersion).toBe('11');
  });

  it('ignores the Not:A-Brand grease brand', async () => {
    const uaData = {
      platform: 'Windows',
      brands: [
        { brand: 'Not:A-Brand', version: '99' },
        { brand: 'Google Chrome', version: '145' },
        { brand: 'Chromium', version: '145' },
      ],
      getHighEntropyValues: () => Promise.resolve({
        platform: 'Windows',
        platformVersion: '19.0.0',
        fullVersionList: [
          { brand: 'Not:A-Brand', version: '99.0.0.0' },
          { brand: 'Google Chrome', version: '145.0.7632.160' },
          { brand: 'Chromium', version: '145.0.7632.160' },
        ],
      }),
    };
    const hints = await getUserAgentClientHints(uaData);
    expect(hints.browserName).toBe('Google Chrome');
    expect(hints.browserVersion).toBe('145.0.7632.160');
    expect(hints.windowsVersion).toBe('11');
  });

  it('falls back to Chromium only when no other brand is present', async () => {
    const uaData = {
      platform: 'Linux',
      brands: [{ brand: 'Chromium', version: '120' }],
      getHighEntropyValues: () => Promise.resolve({
        platform: 'Linux',
        platformVersion: '6.0.0',
        fullVersionList: [{ brand: 'Chromium', version: '120.0.0.0' }],
      }),
    };
    const hints = await getUserAgentClientHints(uaData);
    expect(hints.browserName).toBe('Chromium');
    expect(hints.windowsVersion).toBe(null);
  });

  it('resolves null when getHighEntropyValues rejects', async () => {
    const uaData = { getHighEntropyValues: () => Promise.reject(new Error('nope')) };
    await expect(getUserAgentClientHints(uaData)).resolves.toBe(null);
  });
});
