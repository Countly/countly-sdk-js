import { describe, it, expect } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { testUtils } from '../../../src/plugins/test-utils/index.js';

describe('testUtils plugin', () => {
  it('shouldHoldEventFold reflects testModeEq config', () => {
    const held = createTestClient({ testModeEq: true }).use(testUtils());
    const open = createTestClient({}).use(testUtils());
    expect(held.testUtils.shouldHoldEventFold()).toBe(true);
    expect(open.testUtils.shouldHoldEventFold()).toBe(false);
  });

  it('isUUID matches the legacy UUID-v4 shape check', () => {
    const c = createTestClient({}).use(testUtils());
    expect(c.testUtils.isUUID('9c84583e-d9fc-4f9a-a405-c4dcc502053f')).toBe(true);
    expect(c.testUtils.isUUID('not-a-uuid')).toBe(false);
    expect(c.testUtils.isUUID('[CLY]_temp_id')).toBe(false);
    // legacy regex is unanchored: a UUID embedded in a longer string matches
    expect(c.testUtils.isUUID('x9c84583e-d9fc-4f9a-a405-c4dcc502053fx')).toBe(true);
  });
});

describe('fake request handler accessors', () => {
  it('set/getFakeRequestHandler mutate the shared box; non-functions clear it', () => {
    const box = { handler: null };
    // Build client with the box threaded through config.
    const c = createTestClient({ fakeRequestHandlerBox: box }).use(testUtils());
    const fn = () => ({ status: 200, responseText: '{}' });
    c.testUtils.setFakeRequestHandler(fn);
    expect(c.testUtils.getFakeRequestHandler()).toBe(fn);
    expect(box.handler).toBe(fn);
    c.testUtils.setFakeRequestHandler('nope');
    expect(c.testUtils.getFakeRequestHandler()).toBe(null);
  });

  it('accessors are safe no-ops without a box (modern builds)', () => {
    // Build client WITHOUT fakeRequestHandlerBox — no box in config.
    const c = createTestClient({}).use(testUtils());
    expect(() => c.testUtils.setFakeRequestHandler(() => {})).not.toThrow();
    expect(c.testUtils.getFakeRequestHandler()).toBe(null);
  });
});
