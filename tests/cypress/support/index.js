// Cypress support file. Loaded before each spec.
//
// Mirrors countly-sdk-js's cypress/support/e2e.js: registers shared
// Cypress.Commands (./commands) and the code-coverage support hook.
// We keep the filename as `index.js` to match the path configured by
// `supportFile` in cypress.config.js (we did not rename to e2e.js).
import './commands';
import '@cypress/code-coverage/support';
