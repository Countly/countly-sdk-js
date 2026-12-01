/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/salt.cy.js. One-to-one SDK mapping:
//
//   legacy (shim)                   modern (createClient + events plugin)
//   -----------------------------   --------------------------------------------
//   Countly.init({ salt })          createClient({ salt, ... }).use(events())
//   hp.events()                     hp.events(client)
//   require("../../modules/Utils")  import { calculateChecksum } from '../../modules/Utils.js'
//                                     (tests/modules/Utils.js — UPPERCASE sha256(data+salt),
//                                      matches the modern 'web' saltFormat checksum256)
//
// Salt is supported by the modern SDK: cfg.salt passes through verbatim (no
// rename) and the default 'web' saltFormat appends an UPPERCASE checksum256 to
// the exact GET wire string browserTransport sends (request-builder.js /
// transport.js), so the cy.intercept('GET','**/i?**') capture-and-parse works
// unchanged. appVersion:'0.0' is set so check_commons' av===0 holds (modern core
// does not auto-default app_version); botDetection:false so the Electron UA is
// not flagged a bot and all requests suppressed.
import { createClient, events } from 'countly-sdk-javascript/browser';
import { calculateChecksum } from '../../modules/Utils.js';
var hp = require("../support/helper.js");
const crypto = require('crypto');

let client;
function initMain(salt) {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        appVersion: "0.0",
        botDetection: false,
        salt: salt
    }).use(events());
    window.__cly = client;
}
const salt = "salt";

/**
* Tests for salt consists of:
* 1. Init without salt
* Create events and intercept the SDK requests. Request params should be normal and there should be no checksum
* 2. Init with salt
* Create events and intercept the SDK requests. Request params should be normal and there should be a checksum with length 64
* 3. Node and Web Crypto comparison
* Compare the checksums calculated by node crypto api and SDK's web crypto api for the same data. Should be equal
*/
describe("Salt Tests", () => {
    it("Init without salt", () => {
        hp.haltAndClearStorage(() => {
            initMain(null);
            var rqArray = [];
            hp.events(client);
            cy.intercept("GET", "**/i?**", (req) => {
                const { url } = req;
                rqArray.push(url.split("?")[1]); // get the query string
            });
            cy.wait(1000).then(() => {
                cy.log(rqArray).then(() => {
                    for (const rq of rqArray) {
                        const paramsObject = hp.turnSearchStringToObject(rq);
                        hp.check_commons(paramsObject);
                        expect(paramsObject.checksum256).to.be.not.ok;
                    }
                });
            });
        });
    });
    it("Init with salt", () => {
        hp.haltAndClearStorage(() => {
            initMain(salt);
            var rqArray = [];
            hp.events(client);
            cy.intercept("GET", "**/i?**", (req) => {
                const { url } = req;
                rqArray.push(url.split("?")[1]);
            });
            cy.wait(1000).then(() => {
                cy.log(rqArray).then(() => {
                    for (const rq of rqArray) {
                        const paramsObject = hp.turnSearchStringToObject(rq);
                        hp.check_commons(paramsObject);
                        expect(paramsObject.checksum256).to.be.ok;
                        expect(paramsObject.checksum256.length).to.equal(64);
                        expect(paramsObject.checksum256).to.match(/^[A-F0-9]{64}$/);
                        // TODO: directly check the checksum with the node crypto api. Will need some extra decoding logic
                    }
                });
            });
        });
    });
    it('Node and Web Crypto comparison', () => {
        const hash = sha256("text" + salt).toUpperCase(); // node crypto api
        calculateChecksum("text", salt).then((hash2) => { // SDK uses web crypto api
            expect(hash2).to.equal(hash);
        });
    });
});

/**
 * Calculate sha256 hash of given data
 * @param {*} data - data to hash
 * @returns {string} - sha256 hash
 */
function sha256(data) {
    const hash = crypto.createHash('sha256');
    hash.update(data);
    return hash.digest('hex');
}
