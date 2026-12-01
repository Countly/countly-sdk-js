// Tiny DOM helpers for the showcase: a live log panel and a declarative
// section/control renderer. No framework — plain DOM.

export function logLine(level, message, data) {
  const body = document.getElementById('log-body');
  if (!body) return;
  const line = document.createElement('div');
  line.className = `log-line log-${level}`;
  let text = `${new Date().toLocaleTimeString()}  ${String(message)}`;
  if (data !== undefined) text += ` ${preview(data)}`;
  line.textContent = text;
  body.appendChild(line);
  // Keep the panel bounded — drop the oldest lines past 500.
  while (body.childElementCount > 500) body.removeChild(body.firstElementChild);
  body.scrollTop = body.scrollHeight;
}

export function preview(value) {
  let s;
  try {
    if (value instanceof Map) value = Object.fromEntries(value);
    s = typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  if (s === undefined) s = String(value);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
}

/**
 * Render sections into #sections and matching links into #nav.
 * A section: { id, title, blurb?, controls: Control[], extra?: () => Element }
 * A control: { label, hint?, inputs?: [{ id, placeholder?, value? }],
 *              run: (get: (id) => string) => any | Promise<any> }
 * The control's return value (or thrown error) is written to the log panel.
 */
export function renderSections(sections) {
  const nav = document.getElementById('nav');
  const main = document.getElementById('sections');
  for (const s of sections) {
    const link = document.createElement('a');
    link.href = `#${s.id}`;
    link.textContent = s.title;
    nav.appendChild(link);

    const card = document.createElement('section');
    card.className = 'card';
    card.id = s.id;
    const h = document.createElement('h2');
    h.textContent = s.title;
    card.appendChild(h);
    if (s.blurb) {
      const p = document.createElement('p');
      p.className = 'blurb';
      p.textContent = s.blurb;
      card.appendChild(p);
    }
    for (const control of s.controls) card.appendChild(renderControl(control));
    if (s.extra) card.appendChild(s.extra());
    main.appendChild(card);
  }
}

function renderControl(control) {
  const row = document.createElement('div');
  row.className = 'control';
  const fields = {};
  for (const spec of control.inputs ?? []) {
    const input = document.createElement('input');
    input.placeholder = spec.placeholder ?? spec.id;
    if (spec.value !== undefined) input.value = spec.value;
    fields[spec.id] = input;
    row.appendChild(input);
  }
  const button = document.createElement('button');
  button.textContent = control.label;
  button.addEventListener('click', async () => {
    const get = (id) => fields[id]?.value.trim() ?? '';
    try {
      const result = await control.run(get);
      logLine('ok', result === undefined ? control.label : `${control.label} → ${preview(result)}`);
    } catch (err) {
      logLine('error', `${control.label} ✗ ${err?.message ?? err}`);
    }
  });
  row.appendChild(button);
  if (control.hint) {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = control.hint;
    row.appendChild(hint);
  }
  return row;
}
