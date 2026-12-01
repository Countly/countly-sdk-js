import { describe, it, expect } from 'vitest';
import { parseUrlParts } from '../../../src/adapters/shared/url-parts.js';

describe('parseUrlParts', () => {
  it('splits an absolute URL into origin/path/query/hash', () => {
    const parts = parseUrlParts('http://localhost:9000/reverse-proxy/countly/feedback/rating?a=1#frag');
    expect(parts.origin).toBe('http://localhost:9000');
    expect(parts.pathname).toBe('/reverse-proxy/countly/feedback/rating');
    expect(parts.search).toBe('?a=1');
    expect(parts.hash).toBe('#frag');
  });

  it('treats a scheme-less (relative) URL as an empty origin and a full path', () => {
    const parts = parseUrlParts('/reverse-proxy/countly');
    expect(parts.origin).toBe('');
    expect(parts.pathname).toBe('/reverse-proxy/countly');
  });

  it('returns an empty path for an origin with no path', () => {
    const parts = parseUrlParts('https://main.count.ly');
    expect(parts.origin).toBe('https://main.count.ly');
    expect(parts.pathname).toBe('');
  });

  it('is safe for non-string input', () => {
    expect(parseUrlParts(undefined)).toEqual({ origin: '', pathname: '', search: '', hash: '' });
  });
});
