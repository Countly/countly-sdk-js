import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { forms } from '../../../src/plugins/browser/forms/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

// Legacy fixture: covers text/password/hidden/checkbox-group/ignored/
// textarea/select — every branch of the field walk.
const buildForm = () => {
  const form = document.createElement('form');
  form.setAttribute('id', 'signup');
  form.setAttribute('name', 'signup-form');
  form.setAttribute('action', '/register');
  form.setAttribute('method', 'post');
  form.innerHTML = `
    <input type="text" name="email" value="a@b.c">
    <input type="password" name="pw" value="secret">
    <input type="hidden" name="ref" value="tkn-1">
    <input type="checkbox" name="opts" value="news" checked>
    <input type="checkbox" name="opts" value="promo" checked>
    <input type="checkbox" name="opts" value="spam">
    <input type="text" name="ignored" class="cly_user_ignore" value="dont">
    <textarea name="bio">hello</textarea>
    <select name="plan"><option value="free" selected>Free</option><option value="pro">Pro</option></select>
  `;
  document.body.appendChild(form);
  return form;
};

const submit = (form) =>
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

const lastFormEvent = (client) => {
  const sent = inspectRequests(client.config.transport).sentExcludingConsent();
  expect(sent).toHaveLength(1);
  return sent[0].payload.events[0];
};

describe('forms plugin legacy values with masking', () => {
  it('emits formSubmit with attribute identity + masked field values', async () => {
    const client = createTestClient().use(events()).use(forms());
    await client.flush();
    const form = buildForm();

    submit(form);
    await client.flush();

    const evt = lastFormEvent(client);
    expect(evt.key).toBe('formSubmit');
    const seg = evt.segmentation;
    expect(seg.id).toBe('signup');
    expect(seg.name).toBe('signup-form');
    expect(seg.action).toBe('/register');          // raw attribute, NOT absolutized
    expect(seg.method).toBe('post');
    expect(seg.view).toBe(window.location.pathname);
    expect(seg['input:email']).toBe('a@b.c');
    expect(seg['input:pw']).toBeUndefined();       // password skipped entirely
    expect(seg['input:ref']).toBe('');             // hidden: key created, value withheld (legacy quirk)
    expect(seg['input:opts']).toBe('news, promo'); // checked boxes joined ", "
    expect(seg['input:ignored']).toBeUndefined();  // cly_user_ignore skipped entirely
    expect(seg['input:bio']).toBe('hello');
    expect(seg['input:plan']).toBe('free');        // select via getMultiSelectValues
  });

  it('trackHidden:true collects hidden input values', async () => {
    const client = createTestClient().use(events()).use(forms({ trackHidden: true }));
    await client.flush();
    const form = buildForm();

    submit(form);
    await client.flush();

    expect(lastFormEvent(client).segmentation['input:ref']).toBe('tkn-1');
  });

  it('collectValues:false records the form identity only (modern mask-by-default escape hatch)', async () => {
    const client = createTestClient().use(events()).use(forms({ collectValues: false }));
    await client.flush();
    const form = buildForm();

    submit(form);
    await client.flush();

    const seg = lastFormEvent(client).segmentation;
    expect(seg.id).toBe('signup');
    expect(Object.keys(seg).filter((k) => k.startsWith('input:'))).toEqual([]);
  });

  it("needs the 'forms' consent at the moment of the submission, not the 'events' consent (guide § Platform Specifics, Form Tracking)", async () => {
    const client = createTestClient({ requireConsent: true }).use(events()).use(forms());
    await client.flush();
    const form = buildForm();

    submit(form);                       // no consent
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    client.giveConsent(['events']);     // the events consent alone records nothing
    submit(form);
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    client.removeConsent(['events']);
    client.giveConsent(['forms']);
    submit(form);
    await client.flush();
    expect(lastFormEvent(client).key).toBe('formSubmit');
  });
});

describe('shim track_forms wiring', () => {
  it('Countly.track_forms(parent, trackHidden) routes to the forms plugin', async () => {
    const Countly = wireLegacyShim({
      buildClient: (init) => createTestClient(init).use(events()).use(forms({ autoAttach: false })),
    });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    const form = buildForm();

    submit(form);                       // autoAttach:false → nothing yet
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    Countly.track_forms(document, true);
    submit(form);
    await client.flush();

    const evt = lastFormEvent(client);
    expect(evt.key).toBe('formSubmit');
    expect(evt.segmentation['input:ref']).toBe('tkn-1');     // trackHidden rode through
    await Countly.halt?.();
  });
});
