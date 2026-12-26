import { describe, it, expect, beforeEach } from 'vitest';
import { readOptOutSync, seedModernOptOutFromLegacy } from '../../../src/legacy/legacy-migration.js';

const APP = 'YOUR_APP_KEY';
const modernKey = `countly:${APP}:optout`;

beforeEach(() => localStorage.clear());

describe('readOptOutSync', () => {
  it('is false without a persisted flag and true once the modern key holds "true"', () => {
    expect(readOptOutSync(APP)).toBe(false);
    localStorage.setItem(modernKey, 'true');
    expect(readOptOutSync(APP)).toBe(true);
  });

  it('ignores other values and missing app keys', () => {
    localStorage.setItem(modernKey, 'false');
    expect(readOptOutSync(APP)).toBe(false);
    expect(readOptOutSync(undefined)).toBe(false);
  });
});

describe('seedModernOptOutFromLegacy', () => {
  it('adopts a legacy "<appKey>/cly_ignore" opt-out into the modern key', () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    seedModernOptOutFromLegacy(APP);
    expect(localStorage.getItem(modernKey)).toBe('true');
  });

  it('treats a legacy opt-in (stored "false") as no opt-out', () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'false');
    seedModernOptOutFromLegacy(APP);
    expect(localStorage.getItem(modernKey)).toBeNull();
  });

  it('resolves a namespaced legacy key', () => {
    localStorage.setItem(`ns/${APP}/cly_ignore`, 'true');
    seedModernOptOutFromLegacy(APP, 'ns/');
    expect(localStorage.getItem(modernKey)).toBe('true');
  });

  it('leaves the legacy key in place, and ends the opt-out once the site removed that key', () => {
    localStorage.setItem(`${APP}/cly_ignore`, 'true');
    seedModernOptOutFromLegacy(APP);
    expect(localStorage.getItem(`${APP}/cly_ignore`)).toBe('true');
    localStorage.removeItem(`${APP}/cly_ignore`);
    seedModernOptOutFromLegacy(APP);
    expect(localStorage.getItem(modernKey)).toBeNull();
  });
});
