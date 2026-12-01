import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../../src/testing/index.js';
import { events } from '../../../../src/plugins/events/index.js';
import { forms } from '../../../../src/plugins/browser/forms/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const formWith = (html) => {
  const form = document.createElement('form');
  form.setAttribute('id', 'checkout');
  form.innerHTML = html;
  document.body.appendChild(form);
  return form;
};
const submit = (form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
const segmentationOf = async (client) => {
  await client.flush();
  const sent = inspectRequests(client.config.transport).sentExcludingConsent();
  expect(sent).toHaveLength(1);
  return sent[0].payload.events[0].segmentation;
};

describe('form tracking never records sensitive values (guide § Platform Specifics, Form Tracking)', () => {
  it('leaves out payment card numbers, fields marked by autocomplete as card or one-time code, and secret-like field names', async () => {
    const client = createTestClient().use(events()).use(forms());
    await client.ready;
    const form = formWith(`
      <input name="holder" value="Ada Lovelace">
      <input name="card_number" value="4111 1111 1111 1111">
      <input name="pin" value="1234">
      <input name="expiry" value="12/30">
      <input name="code" autocomplete="one-time-code" value="999999">
      <input name="cc" autocomplete="cc-csc" value="321">
      <input name="shipping_city" value="Paris">
    `);
    submit(form);
    const seg = await segmentationOf(client);
    expect(seg['input:holder']).toBe('Ada Lovelace');
    expect(seg['input:shipping_city']).toBe('Paris');
    for (const key of ['input:card_number', 'input:pin', 'input:expiry', 'input:code', 'input:cc']) expect(seg).not.toHaveProperty(key);
    expect(JSON.stringify(seg)).not.toMatch(/4111|1234|999999|321/);
  });

  it('skips a card number or a social security number typed into any field, unless the field allows it', async () => {
    const client = createTestClient().use(events()).use(forms());
    await client.ready;
    const form = formWith(`
      <input name="reference" value="4111111111111111">
      <input name="note" value="123-45-6789">
      <input name="allowed_note" class="cly_form_allow" value="123-45-6789">
      <input name="order" value="5550123">
    `);
    submit(form);
    const seg = await segmentationOf(client);
    expect(seg).not.toHaveProperty('input:reference');
    expect(seg).not.toHaveProperty('input:note');
    expect(seg['input:allowed_note']).toBe('123-45-6789');
    expect(seg['input:order']).toBe('5550123');
  });

  it('never reads a password the visitor revealed as text, nor fields inside an element marked cly_user_ignore', async () => {
    const client = createTestClient().use(events()).use(forms());
    await client.ready;
    const form = formWith(`
      <input type="password" id="pw" name="login_secret_field" value="hunter2">
      <div class="cly_user_ignore"><input name="inside" value="private"></div>
      <input name="plain" value="kept">
    `);
    form.querySelector('#pw').setAttribute('name', 'shown');
    form.querySelector('#pw').setAttribute('type', 'text');
    await Promise.resolve();
    submit(form);
    const seg = await segmentationOf(client);
    expect(seg['input:plain']).toBe('kept');
    expect(seg).not.toHaveProperty('input:shown');
    expect(seg).not.toHaveProperty('input:inside');
    expect(JSON.stringify(seg)).not.toContain('hunter2');
  });
});
