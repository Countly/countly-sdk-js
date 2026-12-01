import { describe, it, expect } from 'vitest';
import { encodeParams, chooseMethod, serializeWire } from '../../../src/core/payload-encode.js';

describe('encodeParams', () => {
  it('skips undefined and null, JSON-stringifies objects/arrays, String()s the rest', () => {
    expect(encodeParams({ a: 1, b: 'x', c: undefined, d: null, e: { k: 1 }, f: [1, 2] })).toEqual([
      ['a', '1'], ['b', 'x'], ['e', '{"k":1}'], ['f', '[1,2]'],
    ]);
  });
});

describe('chooseMethod — central GET/POST decision (legacy force_post parity)', () => {
  it('forcePost === true → POST regardless of payload size', () => {
    expect(chooseMethod(true, { a: 1 })).toBe('POST');
  });

  it('forcePost === false + small payload → POST (every request is POST)', () => {
    expect(chooseMethod(false, { a: 1, b: 'two' })).toBe('POST');
  });

  it('forcePost === false + querystring > 2000 chars → POST', () => {
    // 'x'.repeat(2100) encodes to a >2000-char querystring even alone.
    expect(chooseMethod(false, { big: 'x'.repeat(2100) })).toBe('POST');
  });

  it('without arguments → POST', () => {
    expect(chooseMethod()).toBe('POST');
  });
});

describe('serializeWire — canonical wire serializer (legacy prepareParams parity)', () => {
  it('sorts keys alphabetically by default', () => {
    expect(serializeWire({ zeta: '1', alpha: '2', mid: '3' }))
      .toBe('alpha=2&mid=3&zeta=1');
  });

  it('preserves insertion order when sorted:false', () => {
    expect(serializeWire({ zeta: '1', alpha: '2' }, { sorted: false }))
      .toBe('zeta=1&alpha=2');
  });

  it('encodes spaces as %20 (encodeURIComponent), never + (URLSearchParams)', () => {
    const out = serializeWire({ k: 'New York' });
    expect(out).toBe('k=New%20York');
    expect(out).not.toContain('+');
  });

  it("leaves ! ~ * ' ( ) unescaped (encodeURIComponent semantics)", () => {
    expect(serializeWire({ k: "a!~*'()b" })).toBe("k=a!~*'()b");
  });

  it('skips undefined AND null values', () => {
    // eslint-disable-next-line no-undefined
    expect(serializeWire({ a: '1', b: undefined, c: null, d: '2' }))
      .toBe('a=1&d=2');
  });

  it('JSON-stringifies objects and arrays before encoding', () => {
    expect(serializeWire({ obj: { k: 1 }, arr: [1, 2] }))
      .toBe('arr=%5B1%2C2%5D&obj=%7B%22k%22%3A1%7D');
  });

  it('pins checksum256 LAST regardless of alphabetical sort', () => {
    const out = serializeWire({ z: '1', checksum256: 'ABCDEF', a: '2' });
    expect(out).toBe('a=2&z=1&checksum256=ABCDEF');
    expect(out.endsWith('&checksum256=ABCDEF')).toBe(true);
  });
});
