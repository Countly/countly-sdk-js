// @vitest-environment node
// The node environment has no DOM, which is how an edge runtime looks to the SDK.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { detectBrowserMetrics } from '../../../src/plugins/metrics/browser-detect.js';

const CHROME_ON_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const FIREFOX_ON_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';

afterEach(() => { vi.unstubAllGlobals(); });

describe('detectBrowserMetrics outside a browser page', () => {
  it('returns {} on an edge runtime that exposes navigator but no window', () => {
    vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers', language: 'en-US' });
    expect(typeof window).toBe('undefined');
    expect(detectBrowserMetrics()).toEqual({});
  });

  it('collects what a web worker of a browser gives', () => {
    class WorkerNavigator { userAgent = CHROME_ON_WINDOWS; language = 'de-DE'; userAgentData = { platform: 'Windows', mobile: false }; }
    vi.stubGlobal('WorkerNavigator', WorkerNavigator);
    vi.stubGlobal('navigator', new WorkerNavigator());
    expect(detectBrowserMetrics()).toEqual({ os: 'Windows', deviceType: 'desktop', locale: 'de-DE', custom: { _ua: CHROME_ON_WINDOWS } });
  });

  it('collects the browser fields once a window exists, and leaves the operating system and the browser to the server', () => {
    vi.stubGlobal('navigator', { userAgent: CHROME_ON_WINDOWS, language: 'en-US' });
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(detectBrowserMetrics()).toEqual({
      deviceType: 'desktop',
      locale: 'en-US',
      density: 2,
      custom: { _ua: CHROME_ON_WINDOWS },
    });
  });

  it('does not read the operating system from navigator.platform either', () => {
    vi.stubGlobal('navigator', { userAgent: FIREFOX_ON_WINDOWS, platform: 'Win32', language: 'de-DE' });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    expect(detectBrowserMetrics()).toEqual({
      deviceType: 'desktop',
      locale: 'de-DE',
      density: 1,
      custom: { _ua: FIREFOX_ON_WINDOWS },
    });
  });

  it('takes the operating system from the client hints', () => {
    vi.stubGlobal('navigator', { userAgent: CHROME_ON_WINDOWS, language: 'en-US', userAgentData: { platform: 'Windows', mobile: false } });
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(detectBrowserMetrics()).toEqual({
      os: 'Windows',
      deviceType: 'desktop',
      locale: 'en-US',
      density: 2,
      custom: { _ua: CHROME_ON_WINDOWS },
    });
  });
});
