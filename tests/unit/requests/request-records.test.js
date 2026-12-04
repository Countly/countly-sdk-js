// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, provideNavigator, requestsReport, scenarioRequests } from '../../../scripts/request-scenarios.mjs';

provideNavigator();
const { default: Countly } = await import('../../../src/legacy/index.js');
const dir = fileURLToPath(new URL('../../../api/requests/', import.meta.url));

describe('request records (api/requests)', () => {
  for (const name of Object.keys(SCENARIOS)) {
    it(`the ${name} scenario sends the requests that api/requests/${name}.json records`, async () => {
      const file = `${dir}${name}.json`;
      expect(existsSync(file), `no api/requests/${name}.json; run npm run requests:update`).toBe(true);
      const recorded = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      const current = requestsReport(await scenarioRequests(Countly, name));
      expect(current, `the requests of the ${name} scenario changed; if that is deliberate, run npm run requests:update, check the difference in api/requests/${name}.json and add a CHANGELOG.md line`).toBe(recorded);
    }, 30000);
  }
});
