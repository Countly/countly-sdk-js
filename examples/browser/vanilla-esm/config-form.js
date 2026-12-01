// Data-driven client-configuration form for the interactive tester.
//
// Renders one input per UI-editable createClient() option (grouped), reads them
// back into a correctly-typed config object, and hands it to `apply(config)`
// which (re-)initializes the client (see main.js). Function/adapter options
// (logger, getSearchQuery, transport, storage, crashFilter) are wired in code
// (client.js) and intentionally not exposed here. appKey + url are required.
import { logLine } from './ui.js';

const CB = 'checkbox', TX = 'text', NU = 'number', SEL = 'select', CSV = 'csv', JSN = 'json';

// The full set of UI-editable createClient() options for the browser entry,
// grouped. `def` seeds the initial form value so the page boots ready-to-use.
export const CONFIG_FIELDS = [
  { group: 'Connection', name: 'appKey', type: TX, def: 'dte_web', required: true, hint: 'required — your Countly app key' },
  { group: 'Connection', name: 'url', type: TX, def: 'https://master.count.ly', required: true, hint: 'required — server base URL' },

  { group: 'Core', name: 'appVersion', type: TX, def: '1.0.0' },
  { group: 'Core', name: 'heartbeatMs', type: NU, hint: 'fold+drain interval ms (default 500)' },
  { group: 'Core', name: 'disableHeartbeat', type: CB },
  { group: 'Core', name: 'disableHeartbeatEventFold', type: CB },
  { group: 'Core', name: 'testMode', type: CB, hint: 'hold request queue (never drains)' },
  { group: 'Core', name: 'testModeEq', type: CB, hint: 'hold event folding' },
  { group: 'Core', name: 'testModeTime', type: NU, hint: 'override request timestamp (epoch ms)' },
  { group: 'Core', name: 'disableSBSUpdates', type: CB, hint: 'do not fetch server behavior settings' },
  { group: 'Core', name: 'behaviorSettings', type: JSN, hint: 'bootstrap SBS, e.g. {"c":{"vt":false}}' },
  { group: 'Core', name: 'enableRemoteConfigAutomaticTriggers', type: CB },
  { group: 'Core', name: 'rcAutoOptinAb', type: CB, def: true },
  { group: 'Core', name: 'disableAutoEnrollAB', type: CB },
  { group: 'Core', name: 'disableOrientationTracking', type: CB },

  { group: 'Identity', name: 'deviceId', type: TX, hint: 'blank = auto UUID' },
  { group: 'Identity', name: 'clearStoredID', type: CB, hint: 'wipe stored id, start fresh' },
  { group: 'Identity', name: 'location', type: JSN, def: '{ "country": "TR", "city": "Istanbul" }', hint: 'init-only; rides begin_session' },
  { group: 'Identity', name: 'sdkName', type: TX },

  { group: 'Privacy', name: 'ignoreReferrers', type: CSV, hint: 'comma list of referrer substrings' },
  { group: 'Privacy', name: 'salt', type: TX, hint: 'enables request tamper-protection' },
  { group: 'Privacy', name: 'saltFormat', type: SEL, options: ['web', 'json'], def: 'web' },
  { group: 'Privacy', name: 'botDetection', type: CB, def: true },
  { group: 'Privacy', name: 'botRegex', type: TX, hint: 'custom bot regex source (string)' },
  { group: 'Privacy', name: 'ignoreVisitor', type: CB, hint: 'disable ALL tracking for this visitor' },
  { group: 'Privacy', name: 'heatmapWhitelist', type: CSV },

  { group: 'Session', name: 'offlineMode', type: CB, hint: 'temp id; hold requests' },

  { group: 'Consent', name: 'requireConsent', type: CB, hint: 'gate tracking behind granted buckets' },
  { group: 'Consent', name: 'consent', type: CSV, hint: 'buckets to grant at init, e.g. events,views,sessions' },

  { group: 'Networking', name: 'useSendBeacon', type: CB, def: true },
  { group: 'Networking', name: 'forcePost', type: CB, def: true },
  { group: 'Networking', name: 'requestTimeoutMs', type: NU, hint: 'default 30000' },
  { group: 'Networking', name: 'failTimeoutMs', type: NU, hint: 'default 60000' },
  { group: 'Networking', name: 'maxRequestAgeHours', type: NU, hint: 'age-evict older requests' },
  { group: 'Networking', name: 'disableBackoff', type: CB },
  { group: 'Networking', name: 'headers', type: JSN, hint: 'extra fetch headers object' },

  { group: 'Storage', name: 'maxQueueSize', type: NU, hint: 'default 1000' },
  { group: 'Storage', name: 'maxEventBatchSize', type: NU, hint: 'default 100' },

  { group: 'Metrics', name: 'disableHealthCheck', type: CB },
  { group: 'Metrics', name: 'metricOverride', type: JSN, hint: 'wire-keyed, e.g. {"_os":"CustomOS"}' },
  { group: 'Metrics', name: 'ua', type: TX, hint: 'user-agent override (metrics._ua)' },

  { group: 'Logging', name: 'enableConsoleLogging', type: CB, def: true },
  { group: 'Logging', name: 'logLevel', type: SEL, options: ['error', 'warn', 'info', 'debug', 'verbose'], def: 'info' },
  { group: 'Logging', name: 'isGlobal', type: CB, def: true, hint: 'false = tag log lines per-instance' },
  { group: 'Logging', name: 'instanceId', type: TX, hint: 'log tag when isGlobal is off' },
];

// Coerce one field's input element to its typed value (undefined = omit).
function coerce(field, el) {
  switch (field.type) {
    case CB:  return el.checked;
    case SEL: return el.value;
    case NU: {
      const v = el.value.trim();
      if (v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error(`${field.name}: "${v}" is not a number`);
      return n;
    }
    case CSV: {
      const arr = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      return arr.length ? arr : undefined;
    }
    case JSN: {
      const v = el.value.trim();
      if (v === '') return undefined;
      try { return JSON.parse(v); }
      catch { throw new Error(`${field.name}: invalid JSON`); }
    }
    default: { // text
      const v = el.value.trim();
      return v === '' ? undefined : v;
    }
  }
}

/**
 * Render the configuration form into `container` and wire the (re-)init button.
 * Auto-applies the default config once so the page boots with a live client.
 * @param {HTMLElement} container
 * @param {(config: object) => (void | Promise<void>)} apply
 */
export function renderConfigForm(container, apply) {
  const fields = {}; // name -> input element

  const card = document.createElement('section');
  card.className = 'card config-card';
  card.id = 'config';

  const h2 = document.createElement('h2');
  h2.textContent = 'Client configuration';
  const blurb = document.createElement('p');
  blurb.className = 'blurb';
  blurb.textContent = 'Set any createClient() option, then Initialize. Re-initializing destroys the current client and builds a new one (a fresh session begins). Function/adapter options (logger, transport, storage, getSearchQuery) are wired in code.';
  card.append(h2, blurb);

  // Group the fields into labelled blocks.
  const groups = [];
  for (const f of CONFIG_FIELDS) {
    let g = groups.find((x) => x.name === f.group);
    if (!g) { g = { name: f.group, items: [] }; groups.push(g); }
    g.items.push(f);
  }

  const grid = document.createElement('div');
  grid.className = 'config-grid';
  for (const g of groups) {
    const block = document.createElement('div');
    block.className = 'config-group';
    const gh = document.createElement('h3');
    gh.className = 'config-group-title';
    gh.textContent = g.name;
    block.appendChild(gh);
    for (const f of g.items) {
      const row = document.createElement('label');
      row.className = 'config-field';
      const name = document.createElement('span');
      name.className = 'config-name';
      name.textContent = f.name + (f.required ? ' *' : '');
      let input;
      if (f.type === CB) {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = f.def === true;
        row.classList.add('is-toggle');
      } else if (f.type === SEL) {
        input = document.createElement('select');
        for (const opt of f.options) {
          const o = document.createElement('option');
          o.value = o.textContent = opt;
          input.appendChild(o);
        }
        input.value = f.def ?? f.options[0];
      } else if (f.type === JSN) {
        input = document.createElement('textarea');
        input.rows = 2;
        if (f.def) input.value = f.def;
      } else {
        input = document.createElement('input');
        input.type = f.type === NU ? 'number' : 'text';
        if (f.def !== undefined && f.def !== true) input.value = f.def;
      }
      input.className = 'config-input';
      fields[f.name] = input;
      // toggles render input-first (checkbox left of label); others label-first.
      if (f.type === CB) row.append(input, name);
      else row.append(name, input);
      if (f.hint) {
        const hint = document.createElement('span');
        hint.className = 'hint';
        hint.textContent = f.hint;
        row.appendChild(hint);
      }
      block.appendChild(row);
    }
    grid.appendChild(block);
  }
  card.appendChild(grid);

  const actions = document.createElement('div');
  actions.className = 'config-actions';
  const initBtn = document.createElement('button');
  initBtn.textContent = 'Initialize / Re-initialize client';
  actions.appendChild(initBtn);
  card.appendChild(actions);

  container.appendChild(card);

  const readConfig = () => {
    const config = {};
    for (const f of CONFIG_FIELDS) {
      const val = coerce(f, fields[f.name]);
      if (val !== undefined) config[f.name] = val;
    }
    if (!config.appKey) throw new Error('appKey is required');
    if (!config.url) throw new Error('url is required');
    return config;
  };

  const doApply = async () => {
    let config;
    try { config = readConfig(); }
    catch (e) { logLine('error', `config: ${e.message}`); return; }
    await apply(config);
  };

  initBtn.addEventListener('click', doApply);
  // Boot once with the default form values.
  doApply();
}
