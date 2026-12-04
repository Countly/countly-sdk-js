// Turns coverage/coverage-summary.json into the Markdown of the job summary.
// Usage: node coverage-summary.mjs [coverage/coverage-summary.json]
import { readFileSync } from 'node:fs';

const summary = JSON.parse(readFileSync(process.argv[2] || 'coverage/coverage-summary.json', 'utf8'));
const total = summary.total;

const pct = (metric) => (typeof metric.pct === 'number' ? metric.pct : 0);
const mark = (value) => (value >= 80 ? '🟢' : value >= 60 ? '🟡' : '🔴');
const cell = (metric) => `${mark(pct(metric))} ${pct(metric).toFixed(1)}% (${metric.covered}/${metric.total})`;

const lines = ['## Code coverage', '', '| Metric | Coverage |', '|---|---|'];
for (const key of ['lines', 'statements', 'functions', 'branches']) {
  lines.push(`| ${key[0].toUpperCase() + key.slice(1)} | ${cell(total[key])} |`);
}
lines.push('', '<details><summary>Per file</summary>', '', '| File | Lines | Branches | Functions | Statements |', '|---|---|---|---|---|');
const files = Object.keys(summary).filter((key) => key !== 'total').sort((a, b) => pct(summary[a].lines) - pct(summary[b].lines));
for (const file of files) {
  const entry = summary[file];
  const name = file.replace(process.cwd().replace(/\\/g, '/') + '/', '');
  lines.push(`| \`${name}\` | ${cell(entry.lines)} | ${cell(entry.branches)} | ${cell(entry.functions)} | ${cell(entry.statements)} |`);
}
lines.push('', '</details>', '');
process.stdout.write(lines.join('\n'));
