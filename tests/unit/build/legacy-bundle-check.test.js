import { describe, it, expect } from 'vitest';
import { checkLegacyBundle } from '../../../scripts/legacy-bundle-check.mjs';

describe('legacy bundle floor check', () => {
  it('accepts what the oldest supported browsers read', () => {
    const r = checkLegacyBundle('const a = async (b, ...c) => { try { await b; } catch { return `t${b}`; } return { ...b, c }; }; for (const i of [1, 2]) { a(i); } var d = /^a+$/gi;');
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
  });

  it('rejects syntax that the oldest supported browsers do not read', () => {
    for (const src of ['var b = a?.b;', 'var c = a ?? 1;', 'a ||= 1;', 'class A { b = 1; }', 'class A { #b() {} }', 'var n = 1_000;', 'var i = 1n;']) {
      const r = checkLegacyBundle(src);
      expect(r.ok, src).toBe(false);
      expect(r.problems.join(' '), src).toMatch(/syntax/i);
    }
  });

  it('rejects regular expressions that the oldest supported browsers do not read', () => {
    for (const src of ['var r = /(?<=a)b/;', 'var r = /(?<year>a)/;', 'var r = /a.b/s;', 'var r = /\\p{L}/u;']) {
      expect(checkLegacyBundle(src).problems.join(' '), src).toContain('regular expression');
    }
  });

  it('rejects browser APIs above the supported floor even when the syntax is old', () => {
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
