import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { freezeTime } from '../../../src/testing/freeze-time.js';
import { users } from '../../../src/plugins/users/index.js';
import { TEMPORARY_ID_VALUE, DEVICE_ID_TYPE_TO_NUMERIC } from '../../../src/core/constants.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => vi.useRealTimers());

describe('temporary-id queue rewrite', () => {
  it('rewrites device_id on queued envelopes when exiting temp-id mode via setID', async () => {
    // Use the `users` plugin — its set() calls builder.build()
    // synchronously, putting an envelope (with device_id = CLY_TEMP_ID) into
    // the request queue. We then exit temp-id mode and confirm the queued
    // envelope is rewritten before drain.
    const client = createTestClient({ offlineMode: true, requireConsent: false }).use(users());
    await client.ready;
    expect(client.deviceId).toBe(TEMPORARY_ID_VALUE);

    client.users.set({ name: 'Alice' });
    client.users.save();
    // Transition to real id BEFORE flushing.
    client.setID('real-user-1');

    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    // Look for the user_details envelope (not the consent_to_send one)
    const userReq = sent.find(r => r.payload.user_details);
    expect(userReq).toBeDefined();
    expect(userReq.payload.device_id).toBe('real-user-1');
  });

  // Selective-rewrite contract: when the
  // queue is a MIX of pre-offline real-id envelopes and temp-placeholder
  // envelopes, only the placeholder ones are re-stamped on temp-exit; the
  // pre-offline envelopes keep their original device_id AND enqueue-time t.
  //
  // Discriminating-t wiring (task-2 review fix): the client is SDK-GENERATED
  // (no deviceId supplied → uuid generated → t:1), enters offline (placeholder
  // envelope frozen at t:2), then exits via disableOfflineMode('new-id')
  // (developer-supplied → t:0).  This ensures every t value is distinct so the
  // assertions are non-trivially exercising the real rewrite path through the
  // client's DEVICE_ID_CHANGED listener.
  it('mixed queue: pre-offline SDK-GENERATED envelopes keep t:1; temp-placeholder envelopes get new id + t:0', async () => {
    // SDK-GENERATED client — no deviceId supplied so the manager generates a
    // UUID and the internal type is sdk-generated (t=1 at enqueue time).
    const client = createTestClient({ requireConsent: false }).use(users());
    await client.ready;
    // Confirm the auto-generated id is NOT the temp placeholder.
    expect(client.deviceId).not.toBe(TEMPORARY_ID_VALUE);
    const preOfflineId = client.deviceId;

    // Queue a request stamped with the SDK-generated id (enqueue-time t=1).
    client.users.set({ name: 'PreOffline' });
    client.users.save();

    // Enter offline mode — subsequent requests get the temp-id placeholder (t=2).
    client.enableOfflineMode();
    client.users.set({ name: 'DuringOffline' });
    client.users.save();

    // Exit offline mode with an explicit new id — only placeholder envelopes
    // rewrite.  disableOfflineMode with explicit newId → developer-supplied
    // exit → rewritten t=0.
    client.disableOfflineMode('new-id');

    // Inspect queue without flushing so we see the raw device_id AND t values.
    const { rq: envelopes } = client.snapshotQueues();
    const preOfflineEnv = envelopes.find(e => e.payload.user_details?.name === 'PreOffline');
    const offlineEnv    = envelopes.find(e => e.payload.user_details?.name === 'DuringOffline');

    expect(preOfflineEnv).toBeDefined();
    expect(offlineEnv).toBeDefined();
    // Pre-offline envelope: original SDK-generated id AND frozen enqueue-time
    // t=1 (sdk-generated) must survive the rewrite pass untouched.
    expect(preOfflineEnv.payload.device_id).toBe(preOfflineId);
    expect(preOfflineEnv.payload.t).toBe(DEVICE_ID_TYPE_TO_NUMERIC['sdk-generated']); // 1
    // Offline (placeholder) envelope: device_id rewritten to new-id AND t
    // rewritten to 0 (developer-supplied) because disableOfflineMode was called
    // with an explicit id.
    expect(offlineEnv.payload.device_id).toBe('new-id');
    expect(offlineEnv.payload.t).toBe(DEVICE_ID_TYPE_TO_NUMERIC['developer-supplied']); // 0 after exit
  });

  it('does NOT rewrite when device-id change is not from temp-id (real → real)', async () => {
    const client = createTestClient({ deviceId: 'old-user' }).use(users());
    await client.ready;

    client.users.set({ name: 'Old' });
    client.users.save();
    // Real → real transition. No rewrite should happen — the queued envelope
    // keeps the OLD device_id (correct: that detail was emitted on behalf of
    // old-user).
    client.changeDeviceID('new-user', { merge: true });

    await client.flush();
    const sent = inspectRequests(client.config.transport).sent;
    const userReq = sent.find(r => r.payload.user_details);
    expect(userReq).toBeDefined();
    expect(userReq.payload.device_id).toBe('old-user');
  });
});
