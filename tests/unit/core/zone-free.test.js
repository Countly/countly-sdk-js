import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  getZoneJsOriginal, sdkSetTimeout, sdkClearTimeout, sdkSetInterval, sdkClearInterval, sdkAddListener, sdkRemoveListener,
} from '../../../src/core/zone-free.js';
import { createTestClient, fakeTransport } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { sessions } from '../../../src/plugins/sessions/index.js';

const SRC = join(process.cwd(), 'src');

/**
 * Patch the timers and the event listener functions as zone.js does: the
 * originals stay under the names Zone.__symbol__ gives, and the patched ones
 * count their calls.
 */
const installFakeZone = () => {
  const symbol = (name) => `__zone_symbol__${name}`;
  const calls = { patched: [] };
  const restore = [];
  globalThis.Zone = { __symbol__: symbol };
  restore.push(() => { delete globalThis.Zone; });
  for (const name of ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']) {
    const original = globalThis[name];
    globalThis[symbol(name)] = original;
    globalThis[name] = (...args) => { calls.patched.push(name); return original(...args); };
    restore.push(() => { globalThis[name] = original; delete globalThis[symbol(name)]; });
  }
  const proto = EventTarget.prototype;
  for (const name of ['addEventListener', 'removeEventListener']) {
    const original = proto[name];
    proto[symbol(name)] = original;
    proto[name] = function patched(...args) { calls.patched.push(name); return original.apply(this, args); };
    restore.push(() => { proto[name] = original; delete proto[symbol(name)]; });
  }
  return { calls, uninstall: () => { for (const fn of restore.reverse()) fn(); } };
};

let zone = null;
afterEach(() => {
  if (zone) { zone.uninstall(); zone = null; }
  vi.useRealTimers();
});

describe('zone-free timers and listeners', () => {
  it('without zone.js they are the timers and listener functions of the runtime', () => {
    vi.useFakeTimers();
    const ran = [];
    sdkSetTimeout(() => ran.push('timeout'), 100);
    const interval = sdkSetInterval(() => ran.push('interval'), 40);
    const cancelled = sdkSetTimeout(() => ran.push('cancelled'), 50);
    sdkClearTimeout(cancelled);
    vi.advanceTimersByTime(100);
    sdkClearInterval(interval);
    vi.advanceTimersByTime(100);
    expect(ran).toEqual(['interval', 'interval', 'timeout']);
    expect(getZoneJsOriginal(globalThis, 'setTimeout')).toBe(globalThis.setTimeout);

    const target = new EventTarget();
    const heard = [];
    const listener = () => heard.push(1);
    sdkAddListener(target, 'ping', listener);
    target.dispatchEvent(new Event('ping'));
    sdkRemoveListener(target, 'ping', listener);
    target.dispatchEvent(new Event('ping'));
    expect(heard).toEqual([1]);
  });

  it('with zone.js they use the originals it kept, so the SDK runs outside the zone', async () => {
    zone = installFakeZone();
    const ran = [];
    const id = sdkSetTimeout(() => ran.push('timeout'), 1);
    const interval = sdkSetInterval(() => ran.push('interval'), 1);
    sdkClearTimeout(sdkSetTimeout(() => ran.push('cancelled'), 1));
    const target = new EventTarget();
    const listener = () => ran.push('heard');
    sdkAddListener(target, 'ping', listener, { passive: true });
    target.dispatchEvent(new Event('ping'));
    sdkRemoveListener(target, 'ping', listener, { passive: true });
    target.dispatchEvent(new Event('ping'));
    await new Promise((resolve) => globalThis.__zone_symbol__setTimeout(resolve, 20));
    sdkClearInterval(interval);
    expect(id).toBeDefined();
    expect(ran).toContain('timeout');
    expect(ran).toContain('interval');
    expect(ran).not.toContain('cancelled');
    expect(ran.filter((r) => r === 'heard')).toHaveLength(1);
    expect(zone.calls.patched).toEqual([]);
  });

  it('ignores a target without listener functions', () => {
    expect(() => sdkAddListener(null, 'x', () => {})).not.toThrow();
    expect(() => sdkRemoveListener(undefined, 'x', () => {})).not.toThrow();
    expect(() => sdkAddListener({}, 'x', () => {})).not.toThrow();
  });

  it('a running client starts no timer and adds no listener inside the zone', async () => {
    zone = installFakeZone();
    const transport = fakeTransport({ alwaysOk: true });
    const client = createTestClient({ transport, disableHeartbeat: false, heartbeatMs: 5, manualSessionControl: false })
      .use(sessions()).use(events());
    await client.ready;
    client.events.track({ key: 'in_zone_app' });
    await new Promise((resolve) => globalThis.__zone_symbol__setTimeout(resolve, 60));
    expect(transport.sent.some((r) => r.payload.events !== undefined)).toBe(true);
    await client.destroy();
    expect(zone.calls.patched).toEqual([]);
  });
});

describe('the SDK source uses the zone-free helpers only', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.js')) files.push(full);
    }
  };
  walk(SRC);
  const checked = files.filter((f) => {
    const rel = relative(SRC, f).replace(/\\/g, '/');
    return !rel.startsWith('testing/') && rel !== 'core/zone-free.js';
  });

  it('calls no timer function and no listener function of the runtime directly', () => {
    const offenders = [];
    const direct = /(?<![\w.$])(?:setTimeout|clearTimeout|setInterval|clearInterval)\(|\.(?:addEventListener|removeEventListener)\??\.?\(/;
    for (const file of checked) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const code = line.replace(/^\s*(\*|\/\/).*$/, '');
        if (direct.test(code)) offenders.push(`${relative(SRC, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
