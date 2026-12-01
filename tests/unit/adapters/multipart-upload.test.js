import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { createClient } from '../../../src/core/client.js';
import { browserTransport } from '../../../src/adapters/browser/transport.js';
import { memoryStorage } from '../../../src/testing/memory-storage.js';
import { users } from '../../../src/plugins/users/index.js';
import { events } from '../../../src/plugins/events/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let forms;
let originalFetch;
beforeEach(() => {
  forms = [];
  originalFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url, init) => {
    if (init && init.body && typeof init.body.entries === 'function') {
      forms.push([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]']));
    }
    return new Response('{"result":"Success"}', { status: 200 });
  });
});
afterEach(() => { globalThis.fetch = originalFetch; });

const build = (extra = {}) => createClient({
  appKey: 'K', url: 'https://srv.example', storage: memoryStorage(), transport: browserTransport(),
  disableHeartbeat: true, disableSBSUpdates: true, disableHealthCheck: true,
  deviceId: 'jane@example.com', ua: 'TestUA/1.0 (x; y)', ...extra,
}).use(events()).use(users());

describe('profile picture upload (multipart/form-data)', () => {
  it('sends the text fields without URL encoding', async () => {
    const client = build();
    await client.ready;
    await client.users.uploadUserProfilePicture(PNG, { name: 'a.png', type: 'image/png' });
    const fields = Object.fromEntries(forms[0]);
    expect(fields.device_id).toBe('jane@example.com');
    expect(JSON.parse(fields.metrics)).toEqual({ _ua: 'TestUA/1.0 (x; y)' });
    expect(fields['user_details[picture]']).toBe('[file]');
  });

  it('with a salt, checksum256 is the SHA-256 of the unencoded fields in sent order plus the salt, as the last field', async () => {
    const client = build({ salt: 's3cret' });
    await client.ready;
    await client.users.uploadUserProfilePicture(PNG, { name: 'a.png', type: 'image/png' });
    const textFields = forms[0].filter(([, v]) => v !== '[file]');
    const [lastKey, lastValue] = textFields[textFields.length - 1];
    expect(lastKey).toBe('checksum256');
    const body = textFields.slice(0, -1).map(([k, v]) => `${k}=${v}`).join('&');
    expect(lastValue).toBe(createHash('sha256').update(body + 's3cret').digest('hex').toUpperCase());
  });
});
