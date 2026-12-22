/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var Utils = require("../../modules/Utils.js");
var hp = require("../support/helper.js");

const SERVER = "https://delivery.count.ly";

function init(extra) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: hp.appKey,
        url: SERVER,
        device_id: "device",
        enable_orientation_tracking: false
    }, extra || {}));
}

describe("The checksum of a request with a salt", () => {
    var texts = ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(63), "a".repeat(64), "a".repeat(1000), "안녕 ü 😀", "lone \ud800 surrogate"];

    function withoutWebCrypto(run) {
        Object.defineProperty(window.crypto, "subtle", { value: undefined, configurable: true });
        var result = run();
        delete window.crypto.subtle;
        return result;
    }

    it("is the same with and without the browser's Web Crypto, which a page without https does not have", () => {
        texts.forEach((text) => {
            var own = withoutWebCrypto(() => Utils.calculateChecksum(text, "salt"));
            cy.wrap(Promise.all([own, Utils.calculateChecksum(text, "salt")])).then(([ownHash, browserHash]) => {
                expect(ownHash, text.slice(0, 20)).to.match(/^[0-9A-F]{64}$/);
                expect(ownHash).to.equal(browserHash);
            });
        });
    });
});

describe("The end of a session", () => {
    it("goes out after the events and the view of the session", () => {
        hp.haltAndClearStorage(() => {
            init({ test_mode: true, test_mode_eq: true });
            Countly.begin_session();
            Countly.track_pageview("page");
            Countly.add_event({ key: "in_session" });
            cy.wait(1200).then(() => {
                Countly.end_session();
                var requests = hp.waitingQueues().requestQ.map((r) => (r.events ? JSON.parse(r.events).map((e) => e.key + (typeof e.dur === "number" ? " ended" : "")).join() : r.end_session ? "end_session" : "begin_session"));
                expect(requests).to.deep.equal(["begin_session", "[CLY]_view,in_session,[CLY]_view ended", "end_session"]);
            });
        });
    });
});

describe("A request that is on its way when the page is left", () => {
    var calls;
    var xhrCalls;
    var originalOpen;

    // answers fetch as the server does and keeps the options it got
    function watch(answer) {
        calls = [];
        xhrCalls = [];
        cy.stub(window, "fetch").callsFake((url, options) => {
            calls.push({ url: url, options: options });
            return answer ? answer(url, options) : Promise.resolve(new Response("{\"result\":\"Success\"}", { status: 200 }));
        });
        originalOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function(method, url) {
            // Cypress uses XMLHttpRequest for its own requests too
            if (new URL(url, window.location.href).origin === SERVER) {
                xhrCalls.push(method + " " + url);
            }
            return originalOpen.apply(this, arguments);
        };
    }
    afterEach(() => {
        XMLHttpRequest.prototype.open = originalOpen;
    });

    function eventCalls() {
        return calls.filter((call) => decodeURIComponent(call.options.body).indexOf("last_event") !== -1);
    }

    it("is finished by the browser, as it is sent with keepalive", () => {
        cy.intercept(SERVER + "/**", { result: "Success" });
        hp.haltAndClearStorage(() => {
            watch();
            init();
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(eventCalls().length).to.equal(1);
                expect(eventCalls()[0].url).to.equal(SERVER + "/i");
                expect(eventCalls()[0].options).to.include({ method: "POST", keepalive: true });
                expect(xhrCalls).to.deep.equal([]);
                expect(Countly._internals.getLocalQueues().requestQ).to.deep.equal([]);
            });
        });
    });

    it("is sent without keepalive when it is over the size a browser allows", () => {
        cy.intercept(SERVER + "/**", { result: "Success" });
        hp.haltAndClearStorage(() => {
            watch();
            init({ max_value_size: 70000 });
            Countly.add_event({ key: "last_event", segmentation: { text: "a".repeat(61000) } });
            cy.wait(2500).then(() => {
                expect(eventCalls().length).to.equal(1);
                expect(eventCalls()[0].options.keepalive).to.equal(false);
            });
        });
    });

    it("is sent the other way when a keepalive request fails, as it does when the page has too many of them", () => {
        cy.intercept(SERVER + "/**", { result: "Success" });
        hp.haltAndClearStorage(() => {
            watch(() => Promise.reject(new TypeError("Failed to fetch")));
            init();
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(eventCalls().length).to.equal(1);
                expect(xhrCalls).to.include("POST " + SERVER + "/i");
                expect(Countly._internals.getLocalQueues().requestQ).to.deep.equal([]);
            });
        });
    });

    it("is sent as before with custom headers, which older browsers refuse together with keepalive", () => {
        cy.intercept(SERVER + "/**", { statusCode: 200, body: { result: "Success" }, headers: { "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Origin": "*" } });
        hp.haltAndClearStorage(() => {
            watch();
            init({ headers: { "x-token": "a" } });
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(calls).to.deep.equal([]);
                expect(xhrCalls).to.include("POST " + SERVER + "/i");
            });
        });
    });
});

describe("A web worker", () => {
    it("sends its data in the body also with force_post off", () => {
        var sent = [];
        cy.intercept("**/i*", (req) => {
            sent.push(req.method + " " + req.url);
            req.reply({ result: "Success" });
        });
        var worker = new Worker("../../test_workers/worker_force_post_off.js", { type: "module" });
        cy.wait(3000).then(() => {
            worker.terminate();
            expect(sent.length).to.be.greaterThan(0);
            sent.forEach((request) => expect(request).to.equal("POST https://delivery.count.ly/i"));
        });
    });
});
