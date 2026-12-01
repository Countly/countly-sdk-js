/* eslint-disable comma-spacing */
/* eslint-disable key-spacing */
/* eslint-disable quote-props */
/* eslint-disable object-curly-spacing */
/* eslint-disable cypress/no-unnecessary-waiting */
/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/reponse_validation.cy.js. Pure
// (status, body) -> boolean validators.
//
//   Countly._internals.isResponseValid       client.testUtils.isResponseValid
//   Countly._internals.isResponseValidBroad   client.testUtils.isResponseValidBroad
//
// These were added to the test-utils plugin (platform-neutral; they call the
// same request-builder validators the client uses internally). Imported via the
// plugins subpath since testUtils is not on the browser entry's export surface.
import { createClient } from 'countly-sdk-javascript/browser';
import { testUtils } from 'countly-sdk-javascript/plugins/test-utils';
var hp = require("../support/helper");

let client;
function initMain() {
    client = createClient({
        appKey: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        testMode: true,
        disableHeartbeatEventFold: true,
    }).use(testUtils());
    window.__cly = client;
}

// a convenience function to test wrong status code options (verbatim)
function variedStatusCodeTestPack(validationFunction, response, result) {
    expect(validationFunction(response)).to.equal(result);
    expect(validationFunction(-500, response)).to.equal(result);
    expect(validationFunction(-400, response)).to.equal(result);
    expect(validationFunction(-301, response)).to.equal(result);
    expect(validationFunction(-300, response)).to.equal(result);
    expect(validationFunction(-201, response)).to.equal(result);
    expect(validationFunction(-200, response)).to.equal(result);
    expect(validationFunction(-100, response)).to.equal(result);
    expect(validationFunction(0, response)).to.equal(result);
    expect(validationFunction(100, response)).to.equal(result);
    expect(validationFunction(300, response)).to.equal(result);
    expect(validationFunction(301, response)).to.equal(result);
    expect(validationFunction(400, response)).to.equal(result);
    expect(validationFunction(500, response)).to.equal(result);
}

function fakeResponseTestPack(validationFunction, result) {
    variedStatusCodeTestPack(validationFunction, numberResponse, result);
    variedStatusCodeTestPack(validationFunction, stringResponse, result);
    variedStatusCodeTestPack(validationFunction, arrayResponse1, result);
    variedStatusCodeTestPack(validationFunction, arrayResponse2, result);
    variedStatusCodeTestPack(validationFunction, arrayResponse3, result);
    variedStatusCodeTestPack(validationFunction, arrayResponse4, result);
    variedStatusCodeTestPack(validationFunction, objectResponse1, result);
    variedStatusCodeTestPack(validationFunction, objectResponse2, result);
    variedStatusCodeTestPack(validationFunction, objectResponse3, result);
    variedStatusCodeTestPack(validationFunction, objectResponse4, result);
    variedStatusCodeTestPack(validationFunction, nullResponse, result);
    variedStatusCodeTestPack(validationFunction, undefinedResponse, result);
}

function fakeResponseKeyTestPack(validationFunction, response, result) {
    expect(validationFunction(200, response)).to.equal(result);
    expect(validationFunction(201, response)).to.equal(result);
}
// responses, stringified from actual parsed responses from the server
const enableRatingResponse = JSON.stringify([{"_id":"619b8dd77730596209194f7e","popup_header_text":"hohoho","popup_comment_callout":"Add comment","popup_email_callout":"Contact me via e-mail","popup_button_callout":"Submit feedback","popup_thanks_message":"Thank you for your feedback","trigger_position":"bleft","trigger_bg_color":"13B94D","trigger_font_color":"FFFFFF","trigger_button_text":"Feedback","target_devices":{"phone":false,"desktop":true,"tablet":false},"target_page":"all","target_pages":["/"],"is_active":"true","hide_sticker":false,"app_id":"6181431e09e272efa5f64305","contact_enable":"true","comment_enable":"true","trigger_size":"l","type":"rating","ratings_texts":["Very dissatisfied","Somewhat dissatisfied","Neither satisfied Nor Dissatisfied","Somewhat Satisfied","Very Satisfied"],"status":true,"targeting":null,"timesShown":22,"ratingsCount":4,"ratingsSum":13}]);
const popupResponse = JSON.stringify({"_id":"619b8dd77730596209194f7e","popup_header_text":"hohoho","popup_comment_callout":"Add comment","popup_email_callout":"Contact me via e-mail","popup_button_callout":"Submit feedback","popup_thanks_message":"Thank you for your feedback","trigger_position":"bleft","trigger_bg_color":"13B94D","trigger_font_color":"FFFFFF","trigger_button_text":"Feedback","target_devices":{"phone":false,"desktop":true,"tablet":false},"target_page":"all","target_pages":["/"],"is_active":"true","hide_sticker":false,"app_id":"6181431e09e272efa5f64305","contact_enable":"true","comment_enable":"true","trigger_size":"l","type":"rating","ratings_texts":["Very dissatisfied","Somewhat dissatisfied","Neither satisfied Nor Dissatisfied","Somewhat Satisfied","Very Satisfied"],"status":true,"targeting":null,"timesShown":23,"ratingsCount":4,"ratingsSum":13});
const remoteConfigResponse = JSON.stringify({"Nightfox":{"test":"250 mg"},"firefox":{"clen":"20 mg"}});

// fake responses for other testing purposes
const numberResponse = 551;
const stringResponse = "551";
const arrayResponse1 = [];
const arrayResponse2 = [{}];
const arrayResponse3 = "[{}]";
const arrayResponse4 = "[]";
const objectResponse1 = {};
const objectResponse2 = {[5]:{}};
const objectResponse3 = "{[]}";
const objectResponse4 = "{}";
const nullResponse = null;
const undefinedResponse = undefined;

describe("Response validation tests ", () => {
    it("isResponseValid, enableRatingResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValid, enableRatingResponse, false);
            expect(client.testUtils.isResponseValid(200, enableRatingResponse)).to.equal(false);
            expect(client.testUtils.isResponseValid(201, enableRatingResponse)).to.equal(false);
        });
    });
    it("isResponseValidBroad, enableRatingResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValidBroad, enableRatingResponse, false);
            expect(client.testUtils.isResponseValidBroad(200, enableRatingResponse)).to.equal(true);
            expect(client.testUtils.isResponseValidBroad(201, enableRatingResponse)).to.equal(true);
        });
    });

    it("isResponseValid, popupResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValid, popupResponse, false);
            expect(client.testUtils.isResponseValid(200, popupResponse)).to.equal(false);
            expect(client.testUtils.isResponseValid(201, popupResponse)).to.equal(false);
        });
    });
    it("isResponseValidBroad, popupResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValidBroad, popupResponse, false);
            expect(client.testUtils.isResponseValidBroad(200, popupResponse)).to.equal(true);
            expect(client.testUtils.isResponseValidBroad(201, popupResponse)).to.equal(true);
        });
    });

    it("isResponseValid, remoteConfigResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValid, remoteConfigResponse, false);
            expect(client.testUtils.isResponseValid(200, remoteConfigResponse)).to.equal(false);
            expect(client.testUtils.isResponseValid(201, remoteConfigResponse)).to.equal(false);
        });
    });
    it("isResponseValidBroad, remoteConfigResponse", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            variedStatusCodeTestPack(client.testUtils.isResponseValidBroad, remoteConfigResponse, false);
            expect(client.testUtils.isResponseValidBroad(200, remoteConfigResponse)).to.equal(true);
            expect(client.testUtils.isResponseValidBroad(201, remoteConfigResponse)).to.equal(true);
        });
    });

    it("isResponseValid, fake responses", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            fakeResponseTestPack(client.testUtils.isResponseValid, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, numberResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, stringResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, arrayResponse1, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, arrayResponse2, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, arrayResponse3, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, arrayResponse4, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, objectResponse1, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, objectResponse2, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, objectResponse3, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, objectResponse4, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, nullResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValid, undefinedResponse, false);
        });
    });
    it("isResponseValidBroad, fake responses", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            fakeResponseTestPack(client.testUtils.isResponseValidBroad, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, numberResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, stringResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, arrayResponse1, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, arrayResponse2, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, arrayResponse3, true);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, arrayResponse4, true);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, objectResponse1, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, objectResponse2, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, objectResponse3, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, objectResponse4, true);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, nullResponse, false);
            fakeResponseKeyTestPack(client.testUtils.isResponseValidBroad, undefinedResponse, false);
        });
    });
});
