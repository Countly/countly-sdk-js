import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { freezeTime } from '../../../../src/testing/freeze-time.js';
import { events } from '../../../../src/plugins/events/index.js';
import { forms } from '../../../../src/plugins/browser/forms/index.js';

beforeEach(() => freezeTime(1716800000000));
afterEach(() => {
  vi.useRealTimers();
  // Clean up any forms created in tests.
  document.body.innerHTML = '';
});

async function settle(client) {
  await client.flush();
}

describe('browser forms plugin', () => {
  it('emits a formSubmit event on submit', async () => {
    const client = createTestClient().use(events()).use(forms());
    await settle(client);

    const form = document.createElement('form');
    form.id = 'signup';
    form.setAttribute('name', 'signup-form');
    document.body.appendChild(form);

    // Dispatch a submit event that bubbles up to document.
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await client.flush();

    const sent = inspectRequests(client.config.transport).sent;
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events).toHaveLength(1);
    expect(sent[0].payload.events[0]).toMatchObject({
      key: 'formSubmit',
      count: 1,
      segmentation: expect.objectContaining({
        id:   'signup',
        name: 'signup-form',
      }),
    });
  });

  it('stops emitting after destroy', async () => {
    const client = createTestClient().use(events()).use(forms());
    await settle(client);

    const form = document.createElement('form');
    document.body.appendChild(form);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await client.flush();
    const before = inspectRequests(client.config.transport).sent.length;
    expect(before).toBe(1);

    await client.destroy();
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(inspectRequests(client.config.transport).sent.length).toBe(before);
  });

  it('respects forms consent gate (no consent → no request)', async () => {
    const client = createTestClient({ requireConsent: true })
      .use(events())
      .use(forms());
    await settle(client);

    const form = document.createElement('form');
    document.body.appendChild(form);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await client.flush();

    expect(inspectRequests(client.config.transport).sent).toHaveLength(0);
  });
});
