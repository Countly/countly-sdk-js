import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { maybeLoadHeatmapPreview } from '../../../src/adapters/browser/heatmap-preview.js';

const payload = { app_key: 'APP', token: 't1', purpose: 'heatmap', url: 'https://dash.count.ly' };
const recorder = () => [...document.querySelectorAll('script')].find((s) => (s.getAttribute('src') || '').includes('/views/heatmap.js'));

beforeEach(() => {
  window.name = '';
  window.location.hash = '';
  localStorage.clear();
  document.querySelectorAll('script, #cly-loader').forEach((el) => el.remove());
});
afterEach(() => { window.location.hash = ''; window.name = ''; delete window.Countly; });

describe('heatmap overlay (guide § Heatmaps, Heatmap Overlay)', () => {
  it('accepts the data after #cly: in the URL hash', () => {
    window.location.hash = `#cly:${encodeURIComponent(JSON.stringify(payload))}`;
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://dash.count.ly' })).toBe(true);
    expect(recorder().getAttribute('src')).toBe('https://dash.count.ly/views/heatmap.js?v=__SDK_VERSION__');
  });

  it('ignores a trailing slash on the dashboard address it was given', () => {
    window.name = `cly:${JSON.stringify({ ...payload, url: 'https://dash.count.ly/' })}`;
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: ['https://dash.count.ly'] })).toBe(true);
    expect(recorder().getAttribute('src')).toBe('https://dash.count.ly/views/heatmap.js?v=__SDK_VERSION__');
  });

  it('shows a loading indicator until the overlay script has loaded', () => {
    window.name = `cly:${JSON.stringify(payload)}`;
    const held = [];
    document.head.appendChild = (node) => { held.push(node); return node; };
    try {
      maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://dash.count.ly' });
      expect(document.getElementById('cly-loader')).not.toBeNull();
      held[0].onload();
      expect(document.getElementById('cly-loader')).toBeNull();
    } finally {
      delete document.head.appendChild;
    }
  });

  it('a hash with another purpose or an address outside the list loads nothing', () => {
    window.location.hash = `#cly:${encodeURIComponent(JSON.stringify({ ...payload, url: 'https://evil.example' }))}`;
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://dash.count.ly' })).toBe(false);
    expect(recorder()).toBeUndefined();
  });
});

describe('what the overlay script reads from window.Countly (guide § Heatmaps, Heatmap Overlay)', () => {
  const open = (extra) => {
    window.name = `cly:${JSON.stringify(payload)}`;
    return maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://dash.count.ly', ...extra });
  };

  it('is set before the script loads on a page without a Countly object', () => {
    expect(open({ namespace: 'shop' })).toBe(true);
    const { Countly } = window;
    expect(Countly.passed_data).toEqual(payload);
    expect([Countly.app_key, Countly.url, Countly.token]).toEqual(['APP', 'https://dash.count.ly', 't1']);
    expect(Countly.getViewUrl()).toBe(window.location.pathname);
    expect(Countly._internals.getValueFromStorage('cly_token')).toBe('t1');
    Countly._internals.setValueInStorage('cly_token', 't2');
    expect(localStorage.getItem('shop/APP/cly_token')).toBe('t2');
    Countly._internals.removeValueFromStorage('cly_token');
    expect(Countly._internals.getValueFromStorage('cly_token')).toBeNull();
  });

  it('is added to the Countly object of the page, whose own functions stay', () => {
    const getViewUrl = () => '/named';
    window.Countly = { q: [], getViewUrl, _internals: { own: true } };
    open();
    expect(window.Countly.getViewUrl).toBe(getViewUrl);
    expect(window.Countly._internals.own).toBe(true);
    expect(window.Countly.passed_data).toEqual(payload);
  });

  it('keeps the token that the overlay renewed when the page loads again with the old one', () => {
    open();
    window.Countly._internals.setValueInStorage('cly_token', 'renewed');
    delete window.Countly;
    open();
    expect(window.Countly._internals.getValueFromStorage('cly_token')).toBe('renewed');
  });
});
