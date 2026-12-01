import { defineConfig } from 'cypress';

// Parallel Cypress harness that drives the MODERN ESM SDK (createClient().use())
// DIRECTLY — no legacy shim. Specs port the legacy tests/cypress specs one-to-one
// onto the modern API + the SDK's own inspection surface (client.snapshotQueues(),
// the ./testing helpers, the test-utils plugin) so a pass/fail reflects whether the
// modern SDK's internal logic is correct on its own, without the shim translating.
//
// Deliberately minimal vs. tests/cypress's cypress.config.js: the modern specs use
// fakeTransport()/memoryStorage(), so there is no HTTP test server and no
// code-coverage task to register here.
export default defineConfig({
  // A failed test runs up to two more times in `cypress run`, as in countly-sdk-js.
  retries: { runMode: 2, openMode: 0 },
  e2e: {
    supportFile: 'tests/cypress-esm/support/index.js',
    fixturesFolder: 'tests/cypress-esm/fixtures',
    specPattern: 'tests/cypress-esm/e2e/**/*.cy.js',
    setupNodeEvents(on, config) {
      return config;
    },
  },
  // Belt-and-suspenders: Electron's default UA contains "HeadlessChrome", which
  // matches the SDK's DEFAULT_BOT_REGEX. The specs ALSO pass botDetection:false,
  // so either layer alone suffices — kept here to mirror tests/cypress.
  userAgent: 'abcd',
});
