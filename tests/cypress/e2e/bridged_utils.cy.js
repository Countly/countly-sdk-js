/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
import { SDK_NAME, SDK_VERSION } from "../../modules/Constants.js";
// import * as Countly from "../../../dist/legacy/index.umd.js";
var hp = require("../support/helper.js");

function initMain(name, version) {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true,
        debug: true,
        sdk_name: name,
        sdk_version: version
    });
}


// tests
describe("Bridged SDK Utilities Tests", () => {
    it("Check if we can override sdk name and version successful", () => {
        hp.haltAndClearStorage(() => {
            initMain('javascript_gtm_web', '24.0.0');
            hp.events();
            cy.fetch_local_request_queue().then((rq) => {
                // the NPS, survey and rating events each move the event queue into a request
                expect(rq).to.have.length(4);
                rq.forEach((request) => {
                    expect(request.sdk_name).to.equal("javascript_gtm_web");
                    expect(request.sdk_version).to.equal("24.0.0");
                });
            });
        });
    });
    it("Check if SDK uses default values if SDK name and version was not overriden", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, undefined);
            hp.events();
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq).to.have.length(4);
                rq.forEach((request) => {
                    expect(request.sdk_name).to.equal(SDK_NAME);
                    expect(request.sdk_version).to.equal(SDK_VERSION);
                });
            });
        });
    });
});