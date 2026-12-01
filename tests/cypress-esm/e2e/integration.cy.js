/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/integration.cy.js. A broad smoke test:
// run the whole integrationMethods() battery on a createClient() instance and
// confirm nothing leaks. The legacy testNormalFlowInt asserted an EXACT 14-
// request queue; the modern SDK folds differently and the battery deliberately
// drops legacy-only calls (group_features/userData.unset/opt_in/report_conversion),
// so per the maintainer's decision we PIN the modern exact request count instead.
import {
    createClient, metrics, sessions, events, orientation, views, users, utm,
    crashes, remoteConfig, apm, abTesting, feedback, starRating, attribution,
    location, spaViews, links, forms, content,
} from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
    }).use(metrics()).use(sessions()).use(events())
        .use(orientation()).use(views()).use(users())
        .use(utm({ tags: undefined })).use(crashes()).use(remoteConfig()).use(apm()).use(abTesting())
        .use(feedback()).use(starRating()).use(attribution()).use(location())
        .use(spaViews()).use(links({ autoAttach: false })).use(forms({ autoAttach: false })).use(content());
    window.__cly = client;
}

describe("Integration test", () => {
    it("int, no consent, no offline_mode", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            const consentStatus = (client.getConsent()?.length ?? 0) > 0;
            const remote = client.remoteConfig.getAll();
            const id = client.deviceId;
            hp.integrationMethods(client);
            cy.fetch_local_request_queue().then((rq) => {
                cy.log(JSON.stringify(rq));
                // PINNED modern exact count (maintainer's decision): the modern
                // userData ops each send their own user_details request (no legacy
                // accumulate-then-fold), so the battery folds to 20 requests, not
                // the legacy 14. The remaining assertions mirror the legacy spec.
                expect(rq.length).to.equal(20);
                expect(consentStatus).to.equal(true); // consent auto-seeds when requireConsent is unset
                expect(remote).to.eql({});            // no remote config downloaded
                expect(rq[0].device_id).to.equal(id);
                expect(rq[0].t).to.equal(1);          // sdk-generated id type (numeric wire `t`)
            });
        });
    });
});
