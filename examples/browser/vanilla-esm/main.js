// Entry point: wires the config form → client factory → method sections + log
// panel. The client is MUTABLE — the config form re-initializes it on demand
// (destroy the old instance, build a new one, re-render everything).
import { BusEvent } from 'countly-sdk-javascript';
import { createShowcaseClient } from './client.js';
import { buildSections } from './sections.js';
import { renderSections, logLine } from './ui.js';
import { renderConfigForm } from './config-form.js';

const nav = document.getElementById('nav');
const sectionsEl = document.getElementById('sections');
const info = document.getElementById('client-info');

let client = null;

function renderPills() {
  info.replaceChildren();
  if (!client) return;
  const pills = {
    'app key': client.appKey,
    'device id': client.deviceId,
    'id type': client.deviceIdType,
    sdk: `${client.config.sdkName}@${client.config.sdkVersion}`,
  };
  for (const [k, v] of Object.entries(pills)) {
    const pill = document.createElement('span');
    pill.className = 'pill';
    pill.textContent = `${k}: ${v}`;
    info.appendChild(pill);
  }
}

/**
 * (Re-)initialize the client from a config object. Destroys any existing
 * instance first (async — clears its bus listeners + tears down queues), then
 * rebuilds the DOM (the renderer is append-only, so containers are cleared
 * first) and re-attaches the live subscriptions.
 * @param {object} config
 */
async function initClient(config) {
  if (client) {
    try { await client.destroy(); } catch { /* terminal; ignore */ }
  }
  // Renderer is append-only — reset the containers before re-rendering.
  nav.replaceChildren();
  sectionsEl.replaceChildren();

  client = createShowcaseClient(config);
  window.__cly = client; // handy for console poking

  renderSections(buildSections(client));
  renderPills();
  client.on(BusEvent.DEVICE_ID_CHANGED, renderPills); // re-subscribe (old one died with destroy)

  // The session begins by itself; the begin() button works with the option manualSessionControl.
  logLine('info', `client initialized — ${config.appKey} @ ${config.url}`);
}

// Render the config form (top of the content column); it boots a client with
// the default values and re-inits when Initialize is clicked.
renderConfigForm(document.getElementById('config-form'), initClient);

document.getElementById('log-clear').addEventListener('click', () => {
  document.getElementById('log-body').replaceChildren();
});

// Best-effort flush on page unload — closes over the mutable `client` so it
// always flushes the current instance.
window.addEventListener('pagehide', () => {
  if (client) client.flush().catch(() => {});
});
