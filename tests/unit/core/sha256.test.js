import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { sha256Hex } from '../../../src/core/sha256.js';

const expected = (text) => createHash('sha256').update(text, 'utf8').digest('hex').toUpperCase();
const texts = ['', 'abc', 'é漢😀', ...Array.from({ length: 140 }, (_, i) => 'x'.repeat(i)), 'long '.repeat(20000)];

afterEach(() => vi.unstubAllGlobals());

describe('sha256Hex', () => {
  it('uses the hash of the browser where the page has it', async () => {
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest');
    expect(await sha256Hex('abc')).toBe('BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD');
    expect(digest).toHaveBeenCalledTimes(1);
    digest.mockRestore();
  });

  it('gives the same hash without it', async () => {
    vi.stubGlobal('crypto', {});
    for (const text of texts) expect(await sha256Hex(text)).toBe(expected(text));
  });

  it('and without TextEncoder', async () => {
    vi.stubGlobal('TextEncoder', undefined);
    for (const text of texts) expect(await sha256Hex(text)).toBe(expected(text));
  });
});
