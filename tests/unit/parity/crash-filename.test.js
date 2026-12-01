import { describe, it, expect } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { crashes } from '../../../src/plugins/crashes/index.js';

const lastCrash = (client) => {
  const sent = inspectRequests(client.config.transport).sentExcludingConsent();
  expect(sent).toHaveLength(1);
  return sent[0].payload.crash;
};

describe('crash fileName fallback when stack is absent', () => {
  it('composes name:message + "in fileName" + "on line:col"', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();

    client.crashes.report({
      name: 'Error', message: 'boom', fileName: 'app.js', lineNumber: 10, columnNumber: 5,
    });
    await client.flush();

    expect(lastCrash(client)._error).toBe('Error:boom\nin app.js\non 10:5');
  });

  it('partial fields compose partially (lineNumber without fileName/column)', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();

    client.crashes.report({ name: 'Error', message: 'boom', lineNumber: 10 });
    await client.flush();

    expect(lastCrash(client)._error).toBe('Error:boom\non 10');
  });

  it('err.stack still wins when present', async () => {
    const client = createTestClient().use(crashes());
    await client.flush();

    client.crashes.report({
      name: 'Error', message: 'boom', stack: 'Error: boom\n  at x (real.js:1:1)',
      fileName: 'ignored.js', lineNumber: 99,
    });
    await client.flush();

    expect(lastCrash(client)._error).toBe('Error: boom\n  at x (real.js:1:1)');
  });
});
