import { describe, it, expect, afterEach } from 'vitest';
import { encodeParams, toQueryString, parseQueryString, utf8ByteLength } from '../../../src/core/payload-encode.js';
import { applySalt } from '../../../src/core/request-builder.js';
import { getGlobal } from '../../../src/core/global.js';

const tricky = {
  plain: 'a b',
  symbols: "!'()~*-_.",
  unicode: 'héllo wörld ✓',
  json: { a: [1, 'x y'], b: null },
  amp: 'a&b=c',
  num: 5,
  skip: undefined,
  nil: null,
};

describe('query encoding without URLSearchParams', () => {
  it('produces the byte-identical form-urlencoded string', () => {
    expect(toQueryString(tricky)).toBe(new URLSearchParams(encodeParams(tricky)).toString());
    expect(toQueryString({})).toBe('');
  });

  it('parses a query string the way URLSearchParams does', () => {
    const qs = new URLSearchParams(encodeParams(tricky)).toString() + '&flag&empty=&plus=a+b';
    const expected = {};
    new URLSearchParams(qs).forEach((v, k) => { expected[k] = v; });
    expect(parseQueryString(qs)).toEqual(expected);
    expect(parseQueryString('?lead=1')).toEqual({ lead: '1' });
    expect(parseQueryString('')).toEqual({});
  });

  it('measures UTF-8 byte length like TextEncoder', () => {
    for (const s of ['abc', 'héllo', '✓✓', '😀 emoji', '']) {
      expect(utf8ByteLength(s)).toBe(new TextEncoder().encode(s).length);
    }
  });
});

describe('salt hashing degrades gracefully without TextEncoder', () => {
  const original = globalThis.TextEncoder;
  afterEach(() => { globalThis.TextEncoder = original; });

  it('sends the payload unsalted instead of throwing', async () => {
    globalThis.TextEncoder = undefined;
    const out = await applySalt({ a: 1 }, { salt: 'pepper' });
    expect(out.payload).toEqual({ a: 1 });
    expect(out.wire).toBeUndefined();
  });
});

describe('getGlobal', () => {
  it('returns the runtime global object', () => {
    expect(getGlobal()).toBe(globalThis);
  });
});
