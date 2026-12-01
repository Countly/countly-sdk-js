import { describe, it, expect, vi } from 'vitest';
import { createTestClient } from '../../../src/testing/index.js';
import { remoteConfig } from '../../../src/plugins/remote-config/index.js';
import { abTesting } from '../../../src/plugins/ab-testing/index.js';

const byModule = (sink, level) => sink.mock.calls.filter(c => c[1] === level && c[4] === 'ModuleRemoteConfig').map(c => c[0]);

describe('remote-config / ab-testing logs [ModuleRemoteConfig]', () => {
  it('logs fetchRemoteConfig entry at INFO', async () => {
    const sink = vi.fn();
    const client = createTestClient({ logger: sink, logLevel: 'verbose' }).use(remoteConfig());
    await client.remoteConfig.fetch().catch(() => {});
    expect(byModule(sink, 'info').some(m => /^fetchRemoteConfig, fetching remote config/.test(m))).toBe(true);
  });

  it('logs an RC answer that is not valid JSON at DEBUG, like any failed request', async () => {
    const sink = vi.fn();
    const transport = { send: async () => ({ ok: true, status: 200, body: 'not-json<<', durationMs: 0 }) };
    const client = createTestClient({ logger: sink, logLevel: 'verbose', transport }).use(remoteConfig());
    await client.remoteConfig.fetch().catch(() => {});
    expect(byModule(sink, 'debug').some(m => /^fetchRemoteConfig, had an issue while parsing the response:\[/.test(m))).toBe(true);
    expect(byModule(sink, 'error')).toEqual([]);
  });

  it('logs an AB answer that is not valid JSON at DEBUG, like any failed request', async () => {
    const sink = vi.fn();
    const transport = { send: async () => ({ ok: true, status: 200, body: 'not-json<<', durationMs: 0 }) };
    const client = createTestClient({ logger: sink, logLevel: 'verbose', transport }).use(remoteConfig()).use(abTesting());
    await client.abTesting.downloadVariantInformation().catch(() => {});
    expect(byModule(sink, 'debug').some(m => /had an issue while parsing the response:\[/.test(m))).toBe(true);
    expect(byModule(sink, 'error')).toEqual([]);
  });
});
