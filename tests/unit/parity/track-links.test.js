import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestClient, inspectRequests } from '../../../src/testing/index.js';
import { events } from '../../../src/plugins/events/index.js';
import { links } from '../../../src/plugins/browser/links/index.js';
import { wireLegacyShim } from '../../../src/legacy/shim.js';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

// <a id="cta" href=...><span>Go</span></a> appended to body — clicking the
// SPAN must resolve to the <a> via closest() (legacy get_closest_element).
const makeLink = () => {
  const a = document.createElement('a');
  a.href = 'https://example.com/dest';
  a.id = 'cta';
  const span = document.createElement('span');
  span.textContent = 'Go';
  a.appendChild(span);
  document.body.appendChild(a);
  return { a, span };
};

const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('links plugin (legacy track_links)', () => {
  it('click INSIDE an <a> emits linkClick {href, text, id, view}', async () => {
    const client = createTestClient().use(events()).use(links());
    await client.flush();
    const { span } = makeLink();

    click(span);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(1);
    const evt = sent[0].payload.events[0];
    expect(evt.key).toBe('linkClick');
    expect(evt.segmentation.href).toBe('https://example.com/dest');
    expect(evt.segmentation.text).toBe('Go');
    expect(evt.segmentation.id).toBe('cta');
    expect(evt.segmentation.view).toBe(window.location.pathname);
  });

  it('clicks that do not resolve to an <a> emit nothing', async () => {
    const client = createTestClient().use(events()).use(links());
    await client.flush();
    const div = document.createElement('div');
    document.body.appendChild(div);

    click(div);
    await client.flush();

    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);
  });

  it("gates: the 'clicks' consent alone records linkClick (guide § Events, Internal Events)", async () => {
    const client = createTestClient({ requireConsent: true }).use(events()).use(links());
    await client.flush();
    const { span } = makeLink();

    click(span);                       // no consent at all
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    client.giveConsent(['clicks']);
    click(span);
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].key).toBe('linkClick');
  });

  it('autoAttach:false skips the document listener; track(parent) scopes to parent (legacy opt-in model)', async () => {
    const client = createTestClient().use(events()).use(links({ autoAttach: false }));
    await client.flush();

    const zone = document.createElement('div');
    document.body.appendChild(zone);
    const inA = document.createElement('a');
    inA.href = 'https://example.com/in';
    zone.appendChild(inA);
    const outA = document.createElement('a');
    outA.href = 'https://example.com/out';
    document.body.appendChild(outA);

    click(outA);                       // nothing attached yet
    await client.flush();
    expect(inspectRequests(client.config.transport).sentExcludingConsent()).toHaveLength(0);

    client.links.track(zone);
    click(outA);                       // outside the tracked parent → ignored
    click(inA);                        // inside → recorded
    await client.flush();
    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].segmentation.href).toBe('https://example.com/in');
  });
});

describe('shim track_links wiring', () => {
  it('Countly.track_links(parent) routes to the links plugin (legacy-entry composition model)', async () => {
    const Countly = wireLegacyShim({
      buildClient: (init) => createTestClient(init).use(events()).use(links({ autoAttach: false })),
    });
    const client = Countly.init({ app_key: 'K', url: 'https://t' });
    await client.ready;
    const { span } = makeLink();

    Countly.track_links();             // default parent = document
    click(span);
    await client.flush();

    const sent = inspectRequests(client.config.transport).sentExcludingConsent();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.events[0].key).toBe('linkClick');
    await Countly.halt?.();
  });
});
