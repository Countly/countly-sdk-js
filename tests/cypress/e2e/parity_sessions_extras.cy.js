/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

const app_key = hp.appKey;

function initMain() {
    Countly.init({
        app_key: app_key,
        url: "https://your.domain.count.ly",
        session_update: 3,
        use_session_cookie: true,
        test_mode: true
    });
}

describe("Sessions extras parity", () => {
    it("cookie-branch end_session keeps the session resumable (extension, not a real end)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.begin_session();
            cy.wait(4250).then(() => {
                // Unforced end with use_session_cookie:true → cookie/asUpdate branch:
                // the wire request is a session_duration extension, NOT end_session.
                Countly.end_session(10);
                cy.fetch_local_request_queue(app_key).then((rq) => {
                    // begin + orientation + heartbeat extension + cookie-branch extension.
                    const ends = rq.filter((r) => Number(r.end_session) === 1);
                    expect(ends.length).to.equal(0);
                    const exts = rq.filter((r) => r.session_duration !== undefined && Number(r.end_session) !== 1);
                    expect(exts.length).to.be.greaterThan(0);
                    // The session cookie persists so the session stays resumable cross-page.
                    cy.getAllLocalStorage().then((all) => {
                        const flat = JSON.stringify(all);
                        expect(flat).to.contain("cly_session");
                    });
                });
            });
        });
    });

    it("an expired cly_session cookie makes the next begin start a fresh session", () => {
        hp.haltAndClearStorage(() => {
            // Seed an EXPIRED cookie before init, as if a sibling tab let it lapse.
            const expiredEpoch = Math.floor(Date.now() / 1000) - 1;
            cy.window().then((win) => {
                win.localStorage.setItem("countly:" + app_key + ":cly_session", String(expiredEpoch));
            });
            initMain();
            Countly.begin_session();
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
