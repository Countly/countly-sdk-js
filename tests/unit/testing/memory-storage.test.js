import { describe, it, expect } from 'vitest';
import { memoryStorage } from '../../../src/testing/memory-storage.js';

describe('memoryStorage', () => {
  it('round-trips values', async () => {
    const s = memoryStorage();
    await s.set('a', '1');
    expect(await s.get('a')).toBe('1');
  });
  it('returns null on missing keys', async () => {
    expect(await memoryStorage().get('x')).toBe(null);
  });
  it('keys() filters by prefix', async () => {
    const s = memoryStorage();
    await s.set('a:x', '1'); await s.set('a:y', '2'); await s.set('b:z', '3');
    expect(await s.keys('a:')).toEqual(['a:x', 'a:y']);
  });
  it('remove deletes', async () => {
    const s = memoryStorage();
    await s.set('a', '1'); await s.remove('a');
    expect(await s.get('a')).toBe(null);
  });
});
