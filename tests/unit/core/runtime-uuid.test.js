import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID, secureRandom21 } from '../../../src/core/runtime-uuid.js';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('runtime-uuid', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('uses globalThis.crypto.randomUUID when available', () => {
    const spy = vi.spyOn(globalThis.crypto, 'randomUUID');
    const uuid = randomUUID();
    expect(spy).toHaveBeenCalledOnce();
    expect(uuid).toMatch(UUID_V4_REGEX);
  });

  it('falls back to Math.random-based v4 when crypto.randomUUID is absent', () => {
    const original = globalThis.crypto.randomUUID;
    // Force the fallback branch by removing randomUUID from the crypto object.
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const uuid = randomUUID();
      expect(uuid).toMatch(UUID_V4_REGEX);
    } finally {
      Object.defineProperty(globalThis.crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});

// legacy secureRandom 21-char event ids (Utils.js)
describe('secureRandom21', () => {
  it('produces a 21-char id: 8 hex-alphabet chars + 13-digit Date.now()', () => {
    const now = 1716800000000; // exactly 13 digits
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const id = secureRandom21();
      expect(id).toHaveLength(21);
      // Leading 8 from the random hex alphabet [0-9a-f].
      expect(id.slice(0, 8)).toMatch(/^[0-9a-f]{8}$/);
      // Trailing 13 are the numeric Date.now() string.
      expect(id.slice(8)).toBe(String(now));
      expect(id.slice(8)).toMatch(/^[0-9]{13}$/);
    } finally {
      spy.mockRestore();
    }
  });

  it('generates distinct ids across calls', () => {
    const a = secureRandom21();
    const b = secureRandom21();
    // The 8 random chars make collisions vanishingly unlikely even within the
    // same millisecond.
    expect(a).not.toBe(b);
  });
});
