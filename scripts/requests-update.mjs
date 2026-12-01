// Writes api/requests/<scenario>.json: the requests each request scenario sends. Run it after a deliberate change to
// the requests, check the difference and add a CHANGELOG.md line.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, provideNavigator, requestsReport, scenarioRequests } from './request-scenarios.mjs';

provideNavigator();
const { default: Countly } = await import('../src/legacy/index.js');
const dir = fileURLToPath(new URL('../api/requests/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(SCENARIOS)) {
  writeFileSync(`${dir}${name}.json`, requestsReport(await scenarioRequests(Countly, name)));
  console.log(`api/requests/${name}.json`);
}
process.exit(0);
