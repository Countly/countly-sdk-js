/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/parity_sessions_extras.cy.js. One-to-one
// SDK mapping (test logic/assertions unchanged):
//
//   legacy (shim)                       modern (createClient + sessions plugin)
//   ---------------------------------   --------------------------------------------
//   Countly.init({...})                 createClient({...}).use(sessions({ sessionCookie:true }))
//   use_session_cookie: true            sessions({ sessionCookie: true })  (plugin opt, not a config key)
//   session_update: 3                   behaviorSettings: { c: { sui: 3 } } (SBS 'sui', shim.js:52-54)
//   test_mode: true                     testMode: true
//   Countly.begin_session()             client.sessions.begin()
//   Countly.end_session(10) [cookie]    client.sessions.end(10, { asUpdate: true })  (sessions/index.js:454-462)
//   cy.fetch_local_request_queue()      -> window.__cly.snapshotQueues().rq (wire-mapped)
//
// The legacy cookie-branch end_session decision (use_session_cookie -> asUpdate)
// lives in the shim wrapper (shim.js), not client.sessions.end(), so we pass
// { asUpdate:true } explicitly. The cly_session expiry is pre-resolved from
// storage into createClient({ initialSessionExpiry }) the way the legacy entry
// does (src/legacy/index.js:146-154), so begin()'s resume branch can decide
// synchronously. Storage is the SPEC frame (where the SDK's adapter writes — see
// the ESM helper); cy.window()/cy.getAllLocalStorage target the AUT frame, so we
// seed/read window.localStorage directly.
import { createClient, sessions } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

const app_key = hp.appKey;

let client;
function initMain() {
    // Legacy use_session_cookie pre-resolves the persisted cly_session expiry
    // into cfg.initialSessionExpiry so begin()'s cookie-resume branch decides
    // synchronously (src/legacy/index.js:146-154). No seeded cookie -> undefined.
    const seededExpiry = window.localStorage.getItem("countly:" + app_key + ":cly_session");
    client = createClient({
        appKey: app_key,
        url: "https://your.domain.count.ly",
        testMode: true,
        behaviorSettings: { c: { sui: 3 } },
        initialSessionExpiry: seededExpiry != null ? Number(seededExpiry) : undefined,
    }).use(sessions({ sessionCookie: true }));
    window.__cly = client;
}

describe("Sessions extras parity", () => {
    it("cookie-branch end_session keeps the session resumable (extension, not a real end)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            client.sessions.begin();
            cy.wait(4250).then(() => {
                // Unforced end with use_session_cookie:true → cookie/asUpdate branch:
                // the wire request is a session_duration extension, NOT end_session.
                client.sessions.end(10, { asUpdate: true });
                cy.fetch_local_request_queue(app_key).then((rq) => {
                    // begin + heartbeat extension + cookie-branch extension.
                    const ends = rq.filter((r) => Number(r.end_session) === 1);
                    expect(ends.length).to.equal(0);
                    const exts = rq.filter((r) => r.session_duration !== undefined && Number(r.end_session) !== 1);
                    expect(exts.length).to.be.greaterThan(0);
                    // The session cookie persists so the session stays resumable cross-page.
                    // (Spec-frame localStorage — where the SDK's storage adapter writes.)
                    const cly = window.localStorage.getItem("countly:" + app_key + ":cly_session");
                    expect(cly, "cly_session cookie persisted").to.be.ok;
                });
            });
        });
    });

    it("an expired cly_session cookie makes the next begin start a fresh session", () => {
        hp.haltAndClearStorage(() => {
            // Seed an EXPIRED cookie before init, as if a sibling tab let it lapse.
            const expiredEpoch = Math.floor(Date.now() / 1000) - 1;
            window.localStorage.setItem("countly:" + app_key + ":cly_session", String(expiredEpoch));
            initMain();
            client.sessions.begin();
            cy.wait(500).then(() => {
                cy.fetch_local_request_queue(app_key).then((rq) => {
                    // Expired cookie at init → begin() does NOT take the resume branch;
                    // a real begin_session is queued.
                    const begins = rq.filter((r) => Number(r.begin_session) === 1);
                    expect(begins.length).to.equal(1);
                });
            });
        });
    });
});
