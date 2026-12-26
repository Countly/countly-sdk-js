import { describe, it, expect, beforeEach } from 'vitest';
import { maybeLoadHeatmapPreview } from '../../../src/adapters/browser/heatmap-preview.js';

// Legacy heatmap recorder-preview whitelisting: when a
// page is opened FROM the Countly dashboard, the dashboard sets window.name to
// `cly:<json>` carrying { app_key, token, purpose, url }. The SDK loads the
// server-side recorder script (`<url>/views/heatmap.js`) — but ONLY when `url`
// is in the configured whitelist (+ the SDK's own url). This is a SECURITY gate:
// it stops the SDK from loading JS from an un-whitelisted (attacker) origin.
const previewName = (data) => 'cly:' + JSON.stringify(data);
const recorderScripts = () => [...document.querySelectorAll('script')]
  .map(s => s.getAttribute('src') || '')
  .filter(s => s.includes('/views/heatmap.js'));

describe('heatmap preview whitelist (security)', () => {
  beforeEach(() => {
    window.name = '';
    localStorage.clear();
    recorderScripts(); // (no-op; documents intent)
    document.querySelectorAll('script').forEach(s => s.remove());
  });

  it('loads the recorder from a WHITELISTED origin and signals ignoreVisitor', () => {
    window.name = previewName({ app_key: 'APP', token: 't1', purpose: 'heatmap', url: 'https://dash.count.ly' });
    const triggered = maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: ['https://dash.count.ly'] });
    expect(triggered).toBe(true);
    expect(recorderScripts()).toContain('https://dash.count.ly/views/heatmap.js?v=__SDK_VERSION__');
  });

  it('does NOT load the recorder from a NON-whitelisted origin (the security case)', () => {
    window.name = previewName({ app_key: 'APP', token: 't1', purpose: 'heatmap', url: 'https://evil.example' });
    const triggered = maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: ['https://dash.count.ly'] });
    expect(triggered).toBe(false);
    expect(recorderScripts()).toHaveLength(0);
  });

  it("allows the SDK's own url by default (no whitelist entry needed; trailing slash ignored)", () => {
    window.name = previewName({ app_key: 'APP', token: 't1', purpose: 'heatmap', url: 'https://app.example.com' });
    const triggered = maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com/', whitelist: [] });
    expect(triggered).toBe(true);
    expect(recorderScripts()).toContain('https://app.example.com/views/heatmap.js?v=__SDK_VERSION__');
  });

  it('no-op when window.name lacks the cly: prefix', () => {
    window.name = 'just-a-window-name';
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [] })).toBe(false);
    expect(recorderScripts()).toHaveLength(0);
  });

  it('no-op on app_key mismatch (non-global instance)', () => {
    window.name = previewName({ app_key: 'OTHER', token: 't', purpose: 'heatmap', url: 'https://app.example.com' });
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [] })).toBe(false);
  });

  it('allows a missing app_key only for a global instance', () => {
    window.name = previewName({ token: 't', purpose: 'heatmap', url: 'https://app.example.com' });
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [], isGlobal: false })).toBe(false);
    document.querySelectorAll('script').forEach(s => s.remove());
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [], isGlobal: true })).toBe(true);
  });

  it('no-op when purpose is not heatmap', () => {
    window.name = previewName({ app_key: 'APP', token: 't', purpose: 'content', url: 'https://app.example.com' });
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [] })).toBe(false);
  });

  it('no-op when token is missing (not a legit dashboard request)', () => {
    window.name = previewName({ app_key: 'APP', purpose: 'heatmap', url: 'https://app.example.com' });
    expect(maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [] })).toBe(false);
  });

  it('stores the auth token (cly_token, namespace-aware) when triggered', () => {
    window.name = previewName({ app_key: 'APP', token: 'tok-9', purpose: 'heatmap', url: 'https://app.example.com' });
    maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [] });
    expect(localStorage.getItem('APP/cly_token')).toBe('tok-9');

    document.querySelectorAll('script').forEach(s => s.remove());
    localStorage.clear();
    window.name = previewName({ app_key: 'APP', token: 'tok-ns', purpose: 'heatmap', url: 'https://app.example.com' });
    maybeLoadHeatmapPreview({ appKey: 'APP', url: 'https://app.example.com', whitelist: [], namespace: 'ns' });
    expect(localStorage.getItem('ns/APP/cly_token')).toBe('tok-ns');
  });
});
