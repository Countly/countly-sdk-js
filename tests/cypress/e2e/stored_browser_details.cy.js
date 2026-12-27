/* eslint-disable require-jsdoc */
// A browser gives its version, the version of the operating system and the phone model a moment after the page asks for
// them. Only the first page of a visitor waits for them: they are stored for the pages after it.
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

const KEY = hp.appKey + "/cly_browser";
const NAMES = ["platform", "platformVersion", "model", "browserName", "browserVersion", "windowsVersion"];

function openPage(options) {
    if (Countly.halt) {
        Countly.halt();
    }
    Countly.init(Object.assign({
        app_key: hp.appKey,
        url: "https://example.count.ly",
        manual_session_control: true,
        test_mode: true
    }, options));
}

function stored() {
    return JSON.parse(localStorage.getItem(KEY));
}

/**
 * Begins a session and gives its metrics when it is in the queue already, or undefined while it waits
 * @returns {Object|undefined} the metrics
 */
function sessionInQueueAtOnce() {
    Countly.begin_session();
    var request = Countly._internals.getLocalQueues().requestQ.filter((r) => r.begin_session)[0];
    return request && JSON.parse(request.metrics || "{}");
}

/**
 * Runs a test in a browser that gives these details, on a visitor's first page
 * @param {string} title - the title of the test
 * @param {Function} test - the test, run without stored data
 */
function onFirstPage(title, test) {
    it(title, function() {
        if (!navigator.userAgentData || !navigator.userAgentData.getHighEntropyValues) {
            this.skip();
        }
        hp.haltAndClearStorage(test);
    });
}

describe("Browser details stored for the next pages", () => {
    onFirstPage("Holds the first session until the browser gave its details, and stores them", () => {
        openPage();
        expect(sessionInQueueAtOnce()).to.equal(undefined);
        cy.wait(300).then(() => {
            var details = stored();
            expect(details.of).to.equal(navigator.userAgent);
            expect(Object.keys(details.hints)).to.deep.equal(NAMES);
        });
    });

    onFirstPage("Does not hold the requests of the next page, and sends the stored details with them", () => {
        openPage();
        cy.wait(300).then(() => {
            var details = stored();
            details.hints.platformVersion = "7.7.7";
            details.hints.windowsVersion = null;
            details.hints.model = "Stored phone";
            localStorage.setItem(KEY, JSON.stringify(details));
            openPage();
            var metrics = sessionInQueueAtOnce();
            expect([metrics._os_version, metrics._device]).to.deep.equal(["7.7.7", "Stored phone"]);
        });
        // what the browser says now replaces them
        cy.wait(300).then(() => expect(stored().hints.model).to.not.equal("Stored phone"));
    });

    onFirstPage("Waits again when the stored details are of another browser version", () => {
        localStorage.setItem(KEY, JSON.stringify({ of: "Another browser", hints: { platformVersion: "7.7.7" } }));
        openPage();
        expect(sessionInQueueAtOnce()).to.equal(undefined);
        cy.wait(300).then(() => expect(stored().of).to.equal(navigator.userAgent));
    });

    onFirstPage("Stores them only with the metrics consent, and deletes them without it", () => {
        openPage({ require_consent: true });
        cy.wait(300).then(() => {
            expect(stored()).to.equal(null);
            Countly.add_consent(["sessions", "metrics"]);
        });
        cy.wait(1300).then(() => {
            expect(stored().of).to.equal(navigator.userAgent);
            Countly.remove_consent(["sessions", "metrics"]);
        });
        cy.wait(1300).then(() => expect(stored()).to.equal(null));
    });

    onFirstPage("Stores nothing for an ignored visitor, and no cookie, which would go to the site with every request", () => {
        openPage({ ignore_visitor: true });
        cy.wait(300).then(() => {
            expect(stored()).to.equal(null);
            openPage({ storage: "cookie" });
        });
        cy.wait(300).then(() => {
            expect(stored()).to.equal(null);
            expect(document.cookie).to.not.contain("cly_browser");
        });
    });
});
