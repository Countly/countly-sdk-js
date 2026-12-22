import { describe, it, expect } from 'vitest';
import { createRequestBuilder, isResponseValidStrict, isResponseValidBroad } from '../../../src/core/request-builder.js';
import { createEventMetadataTracker } from '../../../src/core/event-metadata.js';

const baseCfg = {
  appKey: 'K', url: 'https://t', sdkName: 'javascript_native_web', sdkVersion: '26.6.0',
  appVersion: '4.5.6', forcePost: true, salt: undefined,
};

const buildCtx = (extra = {}) => ({
  deviceId: () => 'dev-1',
  queueSize: () => 0,
  serverLimits: () => ({
    maxKeyLength: 128, maxValueSize: 200, maxValueSizePicture: 4096,
    maxSegmentationValues: 100, maxBreadcrumbCount: 100,
    maxStackTraceLines: 30, maxStackTraceLineLength: 200,
  }),
  ...extra,
});

describe('RequestBuilder.build — base params', () => {
  it('includes all required base fields, the app key included (stored with the request)', () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({ events: [{ key: 'e', count: 1 }] }, buildCtx());
    expect(env.payload).toMatchObject({
      device_id: 'dev-1',
      sdk_name: 'javascript_native_web',
      sdk_version: '26.6.0',
      av: '4.5.6',
    });
    expect(env.payload.timestamp).toBeTypeOf('number');
    expect(env.payload.hour).toBeTypeOf('number');
    expect(env.payload.dow).toBeTypeOf('number');
    expect(env.payload.tz).toBeTypeOf('number');
    expect(env.payload.app_key).toBe(baseCfg.appKey);
  });

  it('omits av when appVersion undefined', () => {
    const b = createRequestBuilder({ ...baseCfg, appVersion: undefined });
    const env = b.build({}, buildCtx());
    expect(env.payload).not.toHaveProperty('av');
  });

  it('ids are unique, also across builder instances (other tabs, later page loads)', () => {
    const b = createRequestBuilder(baseCfg);
    const other = createRequestBuilder(baseCfg);
    const ids = [b.build({}, buildCtx()).id, b.build({}, buildCtx()).id, other.build({}, buildCtx()).id];
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
  });
});

describe('RequestBuilder.build — transport decision', () => {
  it('forcePost:true → POST regardless of payload size', () => {
    const env = createRequestBuilder({ ...baseCfg, forcePost: true }).build({}, buildCtx());
    expect(env.method).toBe('POST');
  });
  it('forcePost:false, small payload → POST (every request is POST)', () => {
    const env = createRequestBuilder({ ...baseCfg, forcePost: false }).build({}, buildCtx());
    expect(env.method).toBe('POST');
  });
  it('forcePost:false, crash payload → POST forced', () => {
    const env = createRequestBuilder({ ...baseCfg, forcePost: false }).build({ crash: { _name: 'E' } }, buildCtx());
    expect(env.method).toBe('POST');
  });
});

describe('RequestBuilder.formatEvent — applies server limits', () => {
  it('truncates event key longer than maxKeyLength', () => {
    const b = createRequestBuilder(baseCfg);
    const long = 'k'.repeat(200);
    const e = b.formatEvent({ key: long, count: 1 }, buildCtx());
    expect(e.key).toHaveLength(128);
  });
  it('truncates segmentation value longer than maxValueSize', () => {
    const b = createRequestBuilder(baseCfg);
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: { x: 'v'.repeat(500) } }, buildCtx());
    expect(e.segmentation.x).toHaveLength(200);
  });
  it('truncates segmentation to maxSegmentationValues entries', () => {
    const b = createRequestBuilder(baseCfg);
    const seg = {};
    for (let i = 0; i < 200; i++) seg[`k${i}`] = `v${i}`;
    const e = b.formatEvent({ key: 'k', count: 1, segmentation: seg }, buildCtx());
    expect(Object.keys(e.segmentation)).toHaveLength(100);
  });
});

describe('Response validators', () => {
  it('strict: 2xx + JSON object with a result, also an empty one', () => {
    expect(isResponseValidStrict(200, '{"result":"Success"}')).toBe(true);
    expect(isResponseValidStrict(200, '{"result":""}')).toBe(true);
    expect(isResponseValidStrict(200, '{"error":"x"}')).toBe(false);
    expect(isResponseValidStrict(200, '[1,2,3]')).toBe(false);
    expect(isResponseValidStrict(500, '{"result":"Success"}')).toBe(false);
    expect(isResponseValidStrict(200, 'not json')).toBe(false);
  });
  it('broad: 2xx + JSON object/array/"No content block found!"', () => {
    expect(isResponseValidBroad(200, '{"a":1}')).toBe(true);
    expect(isResponseValidBroad(200, '[1,2,3]')).toBe(true);
    expect(isResponseValidBroad(200, '"No content block found!"')).toBe(true);
    expect(isResponseValidBroad(200, '"random string"')).toBe(false);
    expect(isResponseValidBroad(404, '{}')).toBe(false);
  });
});

describe('RequestBuilder.stamp — send-time fields', () => {
  it('adds rr at stamp time and keeps the app key the request was built with', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx({ queueSize: () => 7 }));
    const stamped = await b.stamp(env, { appKey: 'NEW_KEY', queueSize: () => 7 });
    expect(stamped.app_key).toBe(baseCfg.appKey);
    expect(stamped.rr).toBe(7);
  });

  it('gives a stored request without an app key the current one', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx());
    delete env.payload.app_key;
    const stamped = await b.stamp(env, { appKey: 'NEW_KEY', queueSize: () => 0 });
    expect(stamped.app_key).toBe('NEW_KEY');
  });
  it('adds checksum256 when salt configured (default web form, sorted canonical)', async () => {
    const b = createRequestBuilder({ ...baseCfg, salt: 's3cr3t' });
    const env = b.build({}, buildCtx());
    const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0 });
    // Default (web) salt form emits UPPERCASE hex (countly-sdk-js wire parity).
    expect(stamped.checksum256).toMatch(/^[A-F0-9]{64}$/);
    // Recompute the legacy prepareParams canonical: sorted keys, each value
    // encodeURIComponent'd, &-joined, salt appended, UPPERCASE hex.
    const { checksum256, ...rest } = stamped;
    const canonical = Object.keys(rest).sort()
      .map((k) => {
        const v = rest[k];
        const str = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
        return `${k}=${encodeURIComponent(str)}`;
      })
      .join('&');
    const enc = new TextEncoder().encode(canonical + 's3cr3t');
    const buf = await globalThis.crypto.subtle.digest('SHA-256', enc);
    const expected = [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    expect(checksum256).toBe(expected);
  });

  it('no checksum256 when salt not configured (regardless of saltFormat)', async () => {
    const b = createRequestBuilder({ ...baseCfg, saltFormat: 'json' });
    const env = b.build({}, buildCtx());
    const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0 });
    expect(stamped).not.toHaveProperty('checksum256');
  });

  // Legacy SDKs stamp numeric `t` (device-id-type) on every
  // /i request. 0=developer-supplied, 1=sdk-generated, 2=temporary-id.
  it('stamps t=0 when deviceIdType is developer-supplied', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx());
    const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0, deviceIdType: 'developer-supplied' });
    expect(stamped.t).toBe(0);
  });
  it('stamps t=1 when deviceIdType is sdk-generated', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx());
    const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0, deviceIdType: 'sdk-generated' });
    expect(stamped.t).toBe(1);
  });
  it('stamps t=2 when deviceIdType is temporary-id', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx());
    const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0, deviceIdType: 'temporary-id' });
    expect(stamped.t).toBe(2);
  });
  it('omits t when deviceIdType is undefined or unknown', async () => {
    const b = createRequestBuilder(baseCfg);
    const env = b.build({}, buildCtx());
    const noType = await b.stamp(env, { appKey: 'K', queueSize: () => 0 });
    expect(noType).not.toHaveProperty('t');
    const unknown = await b.stamp(env, { appKey: 'K', queueSize: () => 0, deviceIdType: 'not-a-real-type' });
    expect(unknown).not.toHaveProperty('t');
  });

  // App_key / rr / checksum256 must be stamped LAST so they
  // override any stray same-named keys a plugin may have placed on the
  // envelope payload. The pre-fix spread had app_key FIRST, so a payload
  // app_key would silently override the canonical one.
  // NOTE: 't' is intentionally NOT in this reserved-override list:
  // enqueue-time t rides in
  // payload.t and wins; payload.t=99 here is preserved as the enqueue-time
  // frozen value — stamp() only fills t when payload.t is absent.
  it('stamp keeps the stored app key, overrides rr, and keeps the enqueue-time t', async () => {
    const b = createRequestBuilder(baseCfg);
    // Forge an envelope whose payload already has these reserved keys.
    const env = b.build({}, buildCtx());
    env.payload.app_key = 'STRAY_KEY';
    env.payload.rr = 999;
    env.payload.t  = 99; // enqueue-time frozen value (e.g. url-provided=3 etc.)
    const stamped = await b.stamp(env, { appKey: 'REAL_KEY', queueSize: () => 3, deviceIdType: 'developer-supplied' });
    expect(stamped.app_key).toBe('STRAY_KEY');
    expect(stamped.rr).toBe(3);
    // Enqueue-time t (payload.t=99) must be preserved; send-time type must NOT override.
    expect(stamped.t).toBe(99);
  });

  it('stamp logs a warning when payload had a reserved key', async () => {
    const warns = [];
    const logger = { warn: (m) => warns.push(m) };
    const b = createRequestBuilder(baseCfg, logger);
    const env = b.build({}, buildCtx());
    env.payload.rr = 5;
    await b.stamp(env, { appKey: 'K', queueSize: () => 0 });
    // 't' and 'app_key' are stored with the request; only rr/checksum256 warn.
    expect(warns.some(m => /rr/.test(m))).toBe(true);
    expect(warns.some(m => /app_key/.test(m))).toBe(false);
    expect(warns.some(m => /\bt\b/.test(m))).toBe(false);
  });

  // Enqueue-time t wins over send-time type resolution.
  // Direct sends (health-check) carry no payload.t and still get the current
  // type stamped at fire time.
  it('stamp preserves an enqueue-time payload.t (queue-time wins; direct sends without t still get send-time type)', async () => {
    const b = createRequestBuilder(baseCfg);
    // Envelope with payload.t already set (enqueue-time frozen by push)
    const envWithT = b.build({}, buildCtx());
    envWithT.payload.t = 2; // temporary-id numeric from enqueue
    const stampedWithT = await b.stamp(envWithT, { appKey: 'K', queueSize: () => 0, deviceIdType: 'developer-supplied' });
    // Enqueue-time t=2 must survive; send-time type (developer-supplied=0) must NOT override.
    expect(stampedWithT.t).toBe(2);
    // Envelope without payload.t (direct send path — health-check etc.)
    const envNoT = b.build({}, buildCtx());
    const stampedNoT = await b.stamp(envNoT, { appKey: 'K', queueSize: () => 0, deviceIdType: 'developer-supplied' });
    // No enqueue-time t → current type (developer-supplied=0) is used.
    expect(stampedNoT.t).toBe(0);
  });
});

// Explicit isCrash flag preferred over the legacy `'crash' in fields`
// heuristic. Both should force POST; the explicit flag avoids coupling
// build() to a literal field name.
describe('RequestBuilder.build — isCrash flag (item 4)', () => {
  it('isCrash:true forces POST even without a "crash" field', () => {
    const env = createRequestBuilder({ ...baseCfg, forcePost: false })
      .build({ events: [{ key: 'x' }] }, buildCtx(), { isCrash: true });
    expect(env.method).toBe('POST');
  });
  it('legacy "crash in fields" still forces POST (back-compat)', () => {
    const env = createRequestBuilder({ ...baseCfg, forcePost: false })
      .build({ crash: { _name: 'E' } }, buildCtx());
    expect(env.method).toBe('POST');
  });
});

// F1: event metadata (id, pvid, cvid, peid).
describe('RequestBuilder.formatEvent — event metadata (F1)', () => {
  it('stamps a unique `id` on every event', () => {
    const b = createRequestBuilder(baseCfg);
    const e1 = b.formatEvent({ key: 'a' }, buildCtx());
    const e2 = b.formatEvent({ key: 'b' }, buildCtx());
    expect(e1.id).toEqual(expect.any(String));
    expect(e1.id.length).toBeGreaterThan(0);
    expect(e2.id).not.toBe(e1.id);
  });

  it('caller-supplied event.id is preserved (lets views plugin own view ids)', () => {
    const b = createRequestBuilder(baseCfg);
    const e = b.formatEvent({ key: '[CLY]_view', id: 'view-abc' }, buildCtx());
    expect(e.id).toBe('view-abc');
  });

  it('chains `peid` across calls via eventMetadata tracker', () => {
    const b = createRequestBuilder(baseCfg);
    const tracker = createEventMetadataTracker();
    const ctx = buildCtx({ eventMetadata: tracker });
    const e1 = b.formatEvent({ key: 'first' }, ctx);
    const e2 = b.formatEvent({ key: 'second' }, ctx);
    const e3 = b.formatEvent({ key: 'third' }, ctx);
    expect(e1.peid).toBe('');
    expect(e2.peid).toBe(e1.id);
    expect(e3.peid).toBe(e2.id);
  });

  it('stamps `cvid` from tracker.currentView() on non-view events; omits on view events', () => {
    const b = createRequestBuilder(baseCfg);
    const tracker = createEventMetadataTracker();
    tracker.setView('view-1');
    const ctx = buildCtx({ eventMetadata: tracker });
    const custom = b.formatEvent({ key: 'click' }, ctx);
    const view   = b.formatEvent({ key: '[CLY]_view', id: 'view-2' }, ctx);
    expect(custom.cvid).toBe('view-1');
    expect(view.cvid).toBeUndefined();
  });

  it('passes through caller-supplied `pvid` on view-close events only', () => {
    const b = createRequestBuilder(baseCfg);
    const tracker = createEventMetadataTracker();
    const ctx = buildCtx({ eventMetadata: tracker });
    const open  = b.formatEvent({ key: '[CLY]_view', id: 'v-2' }, ctx);
    const close = b.formatEvent({ key: '[CLY]_view', id: 'close-1', pvid: 'v-2' }, ctx);
    expect(open.pvid).toBeUndefined();
    expect(close.pvid).toBe('v-2');
  });

  it('formatEvent works without eventMetadata (backward compat)', () => {
    const b = createRequestBuilder(baseCfg);
    const e = b.formatEvent({ key: 'a' }, buildCtx());           // no tracker
    expect(e.id).toEqual(expect.any(String));
    expect(e.peid).toBeUndefined();
    expect(e.cvid).toBeUndefined();
  });
});

// When crypto.subtle.digest is unavailable (insecure HTTP context),
// salted requests must still ship — just without checksum256. A warning is
// emitted via the supplied logger.
describe('RequestBuilder.stamp — sha256 fallback (item 6)', () => {
  it('omits checksum256 + logs warning when subtle.digest is unavailable', async () => {
    const warns = [];
    const logger = { warn: (m) => warns.push(m) };
    // Monkey-patch globalThis.crypto for this test.
    const originalSubtle = globalThis.crypto?.subtle;
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true });
    try {
      const b = createRequestBuilder({ ...baseCfg, salt: 's3cr3t' }, logger);
      const env = b.build({}, buildCtx());
      const stamped = await b.stamp(env, { appKey: 'K', queueSize: () => 0 });
      expect(stamped).not.toHaveProperty('checksum256');
      expect(warns.some(m => /checksum256|subtle/i.test(m))).toBe(true);
      // All other reserved keys still stamped correctly.
      expect(stamped.app_key).toBe('K');
      expect(stamped.rr).toBe(0);
    } finally {
      Object.defineProperty(globalThis.crypto, 'subtle', { value: originalSubtle, configurable: true });
    }
  });
});

describe('formatEvent — internal keys are never truncated (internal_limits parity)', () => {
  it('keeps [CLY]_view intact under a small maxKeyLength while truncating custom keys', () => {
    const builder = createRequestBuilder({ sdkName: 'n', sdkVersion: 'v' });
    const limits = () => ({ maxKeyLength: 8, maxValueSize: 8, maxSegmentationValues: 3 });
    // Internal protocol constant survives (legacy truncates only at the public
    // add_event boundary,; #add_cly_events never touches the key):
    const internal = builder.formatEvent({ key: '[CLY]_view' }, { serverLimits: limits });
    expect(internal.key).toBe('[CLY]_view');
    // Custom keys still truncate:
    const custom = builder.formatEvent({ key: 'a_very_long_custom_key' }, { serverLimits: limits });
    expect(custom.key).toBe('a_very_l');
  });
});
