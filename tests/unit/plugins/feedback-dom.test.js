import { describe, it, expect, beforeEach } from 'vitest';
import { loadCSS, getResolution } from '../../../src/plugins/feedback/dom.js';

describe('feedback dom helpers', () => {
  beforeEach(() => { document.head.innerHTML = ''; });

  it('loadCSS injects a stylesheet link once (deduped by href)', () => {
    loadCSS('https://x.count.ly/surveys/stylesheets/countly-surveys.css');
    loadCSS('https://x.count.ly/surveys/stylesheets/countly-surveys.css');
    const links = document.head.querySelectorAll('link[rel="stylesheet"]');
    expect(links).toHaveLength(1);
    expect(links[0].href).toContain('countly-surveys.css');
  });

  it('getResolution returns positive width/height (happy-dom screen defaults)', () => {
    const res = getResolution();
    expect(res).not.toBeNull();
    expect(res.width).toBeGreaterThan(0);
    expect(res.height).toBeGreaterThan(0);
  });
});
