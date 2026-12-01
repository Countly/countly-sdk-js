// Cypress support file for the modern-ESM harness. Loaded before each spec.
// Mirrors tests/cypress/support/index.js but without the @cypress/code-coverage
// support hook (the modern specs are not instrumented).
import './commands';

// Hermetic boundary: testMode holds the request QUEUE, but the SDK's DIRECT
// requests (health-check on /i?hc=, server-config/SBS on /o/sdk) still fire on
// init — exactly as in the legacy test. Stub them with 200 so nothing reaches
// the real network. The legacy events test let these fail against the fake
// domain; we make it deterministic instead. Catch-all on the SDK host.
beforeEach(() => {
    cy.intercept({ hostname: 'your.domain.count.ly' }, { statusCode: 200, body: { result: 'Success' } });
});
