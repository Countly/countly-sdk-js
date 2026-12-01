/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/upload_user_profile_picture.cy.js.
//
//   legacy (shim)                              modern (createClient + users plugin)
//   ----------------------------------------   --------------------------------------------
//   Countly.uploadUserProfilePicture(blob)     client.users.uploadUserProfilePicture(blob)   (async)
//   Countly._internals.getLocalQueues().requestQ  window.__cly.snapshotQueues().rq
//
// The upload rides the modern request queue as an envelope whose binary lives on
// the `env.upload` side-channel (base64/name/type/field) and is sent multipart at
// drain time. testMode HOLDS the drain (request-queue.js drainOnce returns on
// cfg.testMode), so the envelope stays inspectable. NOTE: we read snapshotQueues()
// DIRECTLY rather than cy.fetch_local_request_queue() — that command runs envelopes
// through toWireShape, which lifts only env.payload and DROPS the env.upload
// side-channel (commands.js), so the image fields would be invisible.
import { createClient, users } from 'countly-sdk-javascript/browser';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        testModeEq: true,
    }).use(users());
    window.__cly = client;
}

describe("Upload user profile picture", () => {
    it("queues a multipart image-upload request when given a File-like object (Blob)", () => {
        hp.haltAndClearStorage(() => {
            initMain();

            // red dot PNG
            const base64Png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAAWgmWQ0AAAAASUVORK5CYII=";
            const binary = Cypress.Blob.base64StringToBlob(base64Png, 'image/png');
            binary.name = "avatar.png";

            cy.wrap(client.users.uploadUserProfilePicture(binary)).then(() => {
                const rq = window.__cly.snapshotQueues().rq;
                const imgReq = rq.find(r => r.upload);
                expect(imgReq).to.be.ok;
                expect(imgReq.upload.name).to.be.oneOf(["avatar.png", "avatar"]);
                expect(imgReq.upload.type).to.equal('image/png');
                expect(imgReq.upload.base64).to.be.a('string').and.to.have.length.greaterThan(0);

                expect(imgReq.payload.user_details).to.be.a('string');
                const ud = JSON.parse(imgReq.payload.user_details);
                expect(ud).to.be.an('object');
            });
        });
    });

    it("rejects non-image files and does not queue requests", () => {
        hp.haltAndClearStorage(() => {
            initMain();

            const txtBlob = new Blob(["hello world"], { type: 'text/plain' });
            txtBlob.name = "test.txt";

            cy.wrap(client.users.uploadUserProfilePicture(txtBlob)).then(() => {
                const rq = window.__cly.snapshotQueues().rq;
                const imgReq = rq.find(r => r.upload);
                expect(imgReq).to.not.exist;
            });
        });
    });
});
