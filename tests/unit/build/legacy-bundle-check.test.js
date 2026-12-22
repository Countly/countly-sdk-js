import { describe, it, expect } from 'vitest';
import { checkLegacyBundle } from '../../../scripts/legacy-bundle-check.mjs';

describe('legacy bundle floor check', () => {
  it('accepts plain ES5 code', () => {
    const r = checkLegacyBundle('var a = function (b) { return b + 1; }; for (var i = 0; i < 2; i++) { a(i); }');
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
  });

  it('rejects syntax newer than ES5', () => {
    for (const src of ['const a = 1;', 'var f = () => 1;', 'var b = a?.b;', 'var c = a ?? 1;', 'async function f() {}', 'var s = `t`;']) {
      const r = checkLegacyBundle(src);
      expect(r.ok, src).toBe(false);
      expect(r.problems.join(' '), src).toMatch(/syntax/i);
    }
  });

  it('rejects browser APIs above the supported floor even when the syntax is ES5', () => {
    const cases = {
      'var p = new URLSearchParams("a=1");': 'URLSearchParams',
      'var o = Object.fromEntries([]);': 'Object.fromEntries',
      'var g = globalThis.crypto;': 'globalThis.',
      'var x = "a".padStart(2, "0");': 'padStart',
      'var y = "a".replaceAll("a", "b");': 'replaceAll',
      'var z = structuredClone({});': 'structuredClone',
    };
    for (const [src, api] of Object.entries(cases)) {
      const r = checkLegacyBundle(src);
      expect(r.ok, src).toBe(false);
      expect(r.problems.join(' '), src).toContain(api);
    }
  });

  it('rejects what old libraries on a page replace: a bind with arguments and Array.from', () => {
    expect(checkLegacyBundle('var f = g.bind(null, 4);').problems.join(' ')).toContain('.bind() with arguments');
    expect(checkLegacyBundle('var l = Array.from(s);').problems.join(' ')).toContain('Array.from');
    expect(checkLegacyBundle('var f = g.bind(this);').ok).toBe(true);
  });

  it('allows the guarded forms the bundle relies on', () => {
    const src = 'var g = typeof globalThis !== "undefined" ? globalThis : self; if (typeof TextEncoder === "function") { new TextEncoder(); } if (typeof AbortController !== "undefined") { new AbortController(); } var s = "x is URLSearchParams in a string";';
    expect(checkLegacyBundle(src)).toEqual({ ok: true, problems: [] });
  });
});
