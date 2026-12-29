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

describe("The last requests of a page", () => {
    var calls;
    var xhrCalls;
    var originalOpen;

    /**
     * Answers fetch as the server does and keeps the options it got. The SDK only uses the fetch of the browser itself, so the
     * stand-in says it is that one
     * @param {Function} [answer] - the answer to give
     */
    function watch(answer) {
        calls = [];
        xhrCalls = [];
        cy.stub(window, "fetch").callsFake((url, options) => {
            calls.push({ url: url, options: options });
            return answer ? answer(url, options) : Promise.resolve(new Response("{\"result\":\"Success\"}", { status: 200 }));
        });
        window.fetch.toString = () => "function fetch() { [native code] }";
        originalOpen = XMLHttpRequest.prototype.open;
        XMLHttpRequest.prototype.open = function(method, url) {
            // Cypress uses XMLHttpRequest for its own requests too
            if (new URL(url, window.location.href).origin === SERVER) {
                xhrCalls.push(method + " " + url);
            }
            return originalOpen.apply(this, arguments);
        };
    }

    /** Puts the page in the background, where a browser can close it at any time */
    function toBackground() {
        cy.stub(document, "hidden").get(() => true);
    }

    beforeEach(() => {
        cy.intercept(SERVER + "/**", { statusCode: 200, body: { result: "Success" }, headers: { "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Origin": "*" } });
    });
    afterEach(() => {
        XMLHttpRequest.prototype.open = originalOpen;
    });

    function eventCalls() {
        return calls.filter((call) => decodeURIComponent(call.options.body).indexOf("last_event") !== -1);
    }

    it("are finished by the browser when the page is in the background, as they are sent with keepalive", () => {
        hp.haltAndClearStorage(() => {
            watch();
            toBackground();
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

    it("are finished by the browser while the visitor is leaving, and requests before that go out as in earlier releases", () => {
        hp.haltAndClearStorage(() => {
            watch();
            init({ manual_session_control: false });
            Countly.track_sessions();
            Countly.add_event({ key: "first_event" });
            cy.wait(2500).then(() => {
                expect(calls).to.deep.equal([]);
                expect(xhrCalls.length).to.be.greaterThan(0);
                xhrCalls = [];
                Countly.add_event({ key: "last_event" });
                window.dispatchEvent(new Event("beforeunload"));
                cy.wait(1500).then(() => {
                    expect(eventCalls().length).to.equal(1);
                    expect(eventCalls()[0].options.keepalive).to.equal(true);
                    expect(xhrCalls).to.deep.equal([]);
                });
            });
        });
    });

    it("are not sent a second time at once when one fails, as the server may have got it", () => {
        hp.haltAndClearStorage(() => {
            watch(() => Promise.reject(new TypeError("Failed to fetch")));
            toBackground();
            init();
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(eventCalls().length).to.equal(1);
                expect(xhrCalls).to.deep.equal([]);
            });
        });
    });

    it("are given up after the request timeout when an answer starts but does not end", () => {
        hp.haltAndClearStorage(() => {
            watch((url, options) => Promise.resolve(new Response(new ReadableStream({
                start(controller) {
                    options.signal.addEventListener("abort", () => controller.error(new DOMException("", "AbortError")));
                }
            }), { status: 200 })));
            toBackground();
            init({ request_timeout_duration: 1 });
            cy.window().then(() => {
                var ended = null;
                Countly._internals.sendFetchRequest("test", SERVER + "/i", { a: 1 }, (error) => {
                    ended = [error];
                }, false, true);
                cy.wait(1800).then(() => {
                    expect(ended && ended[0], "ended as failed").to.equal(true);
                });
            });
        });
    });

    it("leave most of what a browser allows a page to the tools of the site", () => {
        hp.haltAndClearStorage(() => {
            watch();
            toBackground();
            init({ max_value_size: 70000 });
            Countly.add_event({ key: "last_event", segmentation: { text: "a".repeat(17000) } });
            cy.wait(2500).then(() => {
                expect(eventCalls().length).to.equal(1);
                expect(eventCalls()[0].options.keepalive).to.equal(false);
            });
        });
    });

    it("do not go through a fetch that the site replaced, which can add the site's own headers or answer in another form", () => {
        hp.haltAndClearStorage(() => {
            watch();
            var own = [];
            window.fetch = function(url) {
                own.push(url);
                throw new TypeError("headers.append is not a function");
            };
            toBackground();
            init();
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(own.filter((url) => new URL(url, window.location.href).origin === SERVER)).to.deep.equal([]);
                expect(xhrCalls).to.include("POST " + SERVER + "/i");
                expect(Countly._internals.getLocalQueues().requestQ).to.deep.equal([]);
            });
        });
    });

    it("go out as before with custom headers, which older browsers refuse together with keepalive", () => {
        hp.haltAndClearStorage(() => {
            watch();
            toBackground();
            init({ headers: { "x-token": "a" } });
            Countly.add_event({ key: "last_event" });
            cy.wait(2500).then(() => {
                expect(calls).to.deep.equal([]);
                expect(xhrCalls).to.include("POST " + SERVER + "/i");
            });
        });
    });

    /**
     * Sends a file with the SDK
     * @param {Number} size - its bytes
     * @param {Boolean} isLast - the page is going away
     * @param {Function} [callback] - gets the status and the answer
     * @returns {Boolean} whether it is sent
     */
    function sendFile(size, isLast, callback) {
        return Countly._internals.recording.sendFile("/i/file", { device_id: "other", t: 0 }, { a: 1 }, { field: "part", name: "a.gz", blob: new Blob(["x".repeat(size)]) }, callback || (() => {}), isLast);
    }

    it("with a file are finished by the browser too, signed before the page is gone, and a file that is too large is not started", () => {
        hp.haltAndClearStorage(() => {
            watch();
            init({ salt: "salt" });
            cy.then(async() => {
                expect(sendFile(33 * 1024, true), "one of 33 KB").to.equal(false);
                expect(sendFile(32 * 1024, true), "one of 32 KB").to.equal(true);
                // a page that is gone runs no task any more, as the answer of the browser's Web Crypto would be
                for (var i = 0; i < 20; i++) {
                    await null;
                }
                expect(calls.length).to.equal(1);
                expect(calls[0].url).to.equal(SERVER + "/i/file");
                expect(calls[0].options).to.include({ method: "POST", keepalive: true });
                expect(calls[0].options.body.get("device_id")).to.equal("other");
                expect(calls[0].options.body.get("part").size).to.equal(32 * 1024);
                expect(calls[0].options.body.get("checksum256")).to.match(/^[0-9A-F]{64}$/);
                expect(xhrCalls).to.not.include("POST " + SERVER + "/i/file");
            });
        });
    });

    it("with a file make no error of the page when the browser refuses them", () => {
        hp.haltAndClearStorage(() => {
            var errors = [];
            var answers = [];
            var note = (event) => errors.push(event.reason);
            window.addEventListener("unhandledrejection", note);
            watch(() => Promise.reject(new TypeError("Failed to fetch")));
            init();
            cy.then(() => {
                expect(sendFile(10, true, (status, answer) => answers.push([status, answer]))).to.equal(true);
            });
            cy.wait(500).then(() => {
                window.removeEventListener("unhandledrejection", note);
                expect(answers).to.deep.equal([[0, null]]);
                expect(errors).to.deep.equal([]);
            });
        });
    });

    it("with a file go out like the others while the visitor stays, and are not started as the last ones with custom headers", () => {
        hp.haltAndClearStorage(() => {
            watch();
            init({ headers: { "x-token": "a" } });
            cy.then(() => {
                expect(sendFile(33 * 1024, false)).to.equal(true);
                expect(sendFile(10, true)).to.equal(false);
            });
            cy.wait(500).then(() => {
                expect(calls).to.deep.equal([]);
                expect(xhrCalls.filter((call) => call === "POST " + SERVER + "/i/file").length).to.equal(1);
            });
        });
    });

    it("go out as before with a storage object of the site, where the next page finds a request on its way and sends it again", () => {
        hp.haltAndClearStorage(() => {
            var kept = {};
            watch();
            toBackground();
            init({ storage: { getItem: (key) => kept[key], setItem: (key, value) => { kept[key] = value; }, removeItem: (key) => { delete kept[key]; } } });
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
