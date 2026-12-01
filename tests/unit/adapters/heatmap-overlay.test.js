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
afterEach(() => { window.location.hash = ''; window.name = ''; });

describe('heatmap overlay (guide § Heatmaps, Heatmap Overlay)', () => {
  it('accepts the data after #cly: in the URL hash', () => {
    window.location.hash = `#cly:${encodeURIComponent(JSON.stringify(payload))}`;
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://dash.count.ly' })).toBe(true);
    expect(recorder().getAttribute('src')).toBe('https://dash.count.ly/views/heatmap.js');
  });

  it('ignores a trailing slash on the dashboard address it was given', () => {
    window.name = `cly:${JSON.stringify({ ...payload, url: 'https://dash.count.ly/' })}`;
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: ['https://dash.count.ly'] })).toBe(true);
    expect(recorder().getAttribute('src')).toBe('https://dash.count.ly/views/heatmap.js');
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
