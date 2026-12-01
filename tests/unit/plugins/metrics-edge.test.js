// @vitest-environment node
// The node environment has no DOM, which is how an edge runtime looks to the SDK.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { detectBrowserMetrics } from '../../../src/plugins/metrics/browser-detect.js';

const CHROME_ON_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

afterEach(() => { vi.unstubAllGlobals(); });

describe('detectBrowserMetrics outside a browser page', () => {
  it('returns {} on an edge runtime that exposes navigator but no window', () => {
    vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers', language: 'en-US' });
    expect(typeof window).toBe('undefined');
    expect(detectBrowserMetrics()).toEqual({});
  });

  it('collects the browser fields once a window exists', () => {
    vi.stubGlobal('navigator', { userAgent: CHROME_ON_WINDOWS, language: 'en-US' });
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    expect(detectBrowserMetrics()).toEqual({
      os: 'Windows',
      osVersion: '10.0',
      browser: 'Chrome',
      browserVersion: '120.0.0.0',
      deviceType: 'desktop',
      locale: 'en-US',
      density: 2,
      custom: { _ua: CHROME_ON_WINDOWS },
    });
  });
});
