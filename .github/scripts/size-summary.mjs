// Turns the JSON output of size-limit into the Markdown of the job summary. The sizes only report: a bundle over its
// limit does not fail the job. Usage: node size-summary.mjs <size-limit --json output>
import { readFileSync } from 'node:fs';

const results = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const kb = (bytes) => `${(bytes / 1000).toFixed(2)} kB`;

const lines = ['## Bundle size (gzip)', '', 'This report does not fail the job.', '', '| Bundle | Size | Limit | |', '|---|---|---|---|'];
for (const result of results) {
  const limit = typeof result.sizeLimit === 'number' ? kb(result.sizeLimit) : '-';
  lines.push(`| ${result.name} | ${kb(result.size)} | ${limit} | ${result.passed === false ? '🔴 over the limit' : '🟢'} |`);
}
lines.push('');
process.stdout.write(lines.join('\n'));
