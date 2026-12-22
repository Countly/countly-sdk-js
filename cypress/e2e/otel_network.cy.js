/* eslint-disable require-jsdoc */
// The spans autoInstrument records for the requests of a page, and that those requests stay as they are.
var Countly = require("../../Countly.otel.js");
var hp = require("../support/helper");
const { APP_KEY, requestsOf, startOtel, waitForRecords } = require("../support/otel_helper");

const networkOnly = { documentLoad: false, spaNavigation: false, webVitals: false, captureErrors: false, deviceMetrics: false };
const API = "https://api.example.com";

/**
 * Starts the SDK with the recording of requests only, against a stand-in API
 * @param {Object} extra - more autoInstrument settings
 * @param {Function} test - called once the SDK runs
 */
function startNetwork(extra, test) {
    startOtel({ autoInstrument: Object.assign({}, networkOnly, extra) }, null, (server) => {
        cy.intercept("GET", API + "/orders/42?token=abc*", { statusCode: 200, body: "{\"id\":42}", headers: { "access-control-allow-origin": "*" } }).as("order");
        cy.intercept("POST", API + "/orders", { statusCode: 503, body: "busy", headers: { "access-control-allow-origin": "*" } }).as("create");
        cy.intercept("GET", API + "/broken", { forceNetworkError: true }).as("broken");
        cy.intercept("GET", API + "/slow", { statusCode: 200, body: "slow", delay: 5000, headers: { "access-control-allow-origin": "*" } }).as("slowAnswer").then(() => test(server));
    });
}

/**
 * Makes a request with XMLHttpRequest
 * @param {string} method - HTTP method
 * @param {string} url - address
 * @param {Function=} prepare - called with the object before it is sent
 * @returns {Promise<Object>} the event that ended it and the status
 */
function xhrRequest(method, url, prepare) {
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url);
        ["load", "error", "timeout", "abort"].forEach((type) => {
            xhr["on" + type] = () => resolve({ type, status: xhr.status, text: xhr.responseText });
        });
        if (prepare) {
            prepare(xhr);
        }
        xhr.send();
    });
}

describe("Countly.otel, requests of the page", () => {
    after(() => {
        cy.task("otlpStop");
    });

    const clients = {
        fetch: {
            get: (url) => fetch(url).then((response) => response.text().then((text) => ({ status: response.status, text }))),
            post: (url) => fetch(url, { method: "POST", body: "x" }).then((response) => ({ status: response.status })),
            fail: (url) => fetch(url).then(() => "taken", (error) => error.name),
            cancel: (url) => {
                const controller = new AbortController();
                setTimeout(() => controller.abort(), 50);
                return fetch(url, { signal: controller.signal }).then(() => "taken", (error) => error.name);
            },
            failure: "TypeError",
            cancelled: "AbortError",
            errorType: "TypeError"
        },
        XMLHttpRequest: {
            get: (url) => xhrRequest("GET", url),
            post: (url) => xhrRequest("POST", url),
            fail: (url) => xhrRequest("GET", url).then((result) => result.type),
            cancel: (url) => xhrRequest("GET", url, (xhr) => setTimeout(() => xhr.abort(), 50)).then((result) => result.type),
            failure: "error",
            cancelled: "abort",
            errorType: "NetworkError"
        }
    };

    Object.keys(clients).forEach((name) => {
        const client = clients[name];

        it("Records a request of " + name + " that the server answers, with its secrets taken out", () => {
            startNetwork({}, () => {
                const before = Date.now();
                cy.wrap(null).then(() => client.get(API + "/orders/42?token=abc&page=1")).then((answer) => {
                    expect([answer.status, answer.text], "what the page gets").to.deep.equal([200, "{\"id\":42}"]);
                    Countly.otel.flush();
                });
                cy.get("@order").its("request.headers").should("not.have.property", "traceparent");
                waitForRecords("traces", 1).then((spans) => {
                    expect(spans.length).to.equal(1);
                    expect([spans[0].name, spans[0].kind, spans[0].status.code]).to.deep.equal(["GET /orders/{id}", 3, undefined]);
                    expect(spans[0].attributes).to.deep.equal({
                        "http.request.method": "GET",
                        "url.full": API + "/orders/42?token=REDACTED&page=1",
                        "server.address": "api.example.com",
                        "server.port": 443,
                        "http.response.status_code": 200
                    });
                    expect(Number(spans[0].startTimeUnixNano) / 1e6).to.be.at.least(before - 1);
                    expect(Number(spans[0].endTimeUnixNano)).to.be.at.least(Number(spans[0].startTimeUnixNano));
                });
            });
        });

        it("Records an error answer, a broken connection and a cancelled request of " + name, () => {
            startNetwork({}, () => {
                cy.wrap(null).then(() => client.post(API + "/orders")).then((answer) => {
                    expect(answer.status).to.equal(503);
                    return client.fail(API + "/broken");
                }).then((outcome) => {
                    expect(outcome).to.equal(client.failure);
                    return client.cancel(API + "/slow");
                }).then((outcome) => {
                    expect(outcome).to.equal(client.cancelled);
                    Countly.otel.flush();
                });
                waitForRecords("traces", 3).then((spans) => {
                    const read = spans.map((span) => [span.name, span.status.code, span.attributes["http.response.status_code"], span.attributes["error.type"], span.events.map((event) => event.name)]);
                    expect(read).to.deep.equal([
                        ["POST /orders", 2, 503, "503", []],
                        ["GET /broken", 2, undefined, client.errorType, []],
                        ["GET /slow", undefined, undefined, undefined, ["abort"]]
                    ]);
                });
            });
        });
    });

    it("Never records the requests of the SDK itself", () => {
        startNetwork({}, (server) => {
            Countly.otel.recordMetric("m", 1);
            cy.wrap(null).then(() => Countly.otel.flush()).then(() => new Promise((resolve) => {
                Countly._internals.makeNetworkRequest("test", server + "/i", { app_key: APP_KEY }, resolve, true);
            })).then(() => client204(server)).then(() => {
                Countly.otel.flush();
            });
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name), "only the request of the page to the same host").to.deep.equal(["GET /of-the-page"]);
            });
            cy.task("otlpRequests").then((requests) => {
                expect(requests.filter((request) => request.path === "/i").length, "requests of the SDK that arrived").to.be.at.least(1);
                expect(requestsOf(requests, "metrics").length).to.equal(1);
            });
        });
    });

    /**
     * Makes a request of the page to the host of the Countly server
     * @param {string} server - the URL of the server
     * @returns {Promise} settles with the answer
     */
    function client204(server) {
        return fetch(server + "/of-the-page").then((response) => response.status);
    }

    it("Sends the trace header only when asked to, to the page's own origin and the named targets", () => {
        startNetwork({ propagateTraceHeaders: true, propagateTargets: ["api.example.com", "https://other.example.com/v1"] }, () => {
            cy.intercept("GET", "/same-origin", { statusCode: 200, body: "a" }).as("same");
            cy.intercept("GET", "https://other.example.com/v1/a", { statusCode: 200, body: "a", headers: { "access-control-allow-origin": "*" } }).as("inPath");
            cy.intercept("GET", "https://other.example.com/v10/a", { statusCode: 200, body: "a", headers: { "access-control-allow-origin": "*" } }).as("outOfPath");
            cy.intercept("GET", "https://api.example.com.evil.example/?x=api.example.com", { statusCode: 200, body: "a", headers: { "access-control-allow-origin": "*" } }).as("lookalike").then(() => fetch("/same-origin"))
                .then(() => fetch(API + "/orders/42?token=abc", { headers: { "X-Own": "kept" } }))
                .then(() => fetch("https://other.example.com/v1/a"))
                .then(() => fetch("https://other.example.com/v10/a"))
                .then(() => fetch("https://api.example.com.evil.example/?x=api.example.com"))
                .then(() => {
                    Countly.otel.flush();
                });
            cy.get("@outOfPath").its("request.headers").should("not.have.property", "traceparent");
            cy.get("@lookalike").its("request.headers").should("not.have.property", "traceparent");
            cy.get("@order").its("request.headers").should("have.property", "x-own", "kept");
            waitForRecords("traces", 5).then((spans) => {
                const header = (span) => "00-" + span.traceId + "-" + span.spanId + "-01";
                cy.get("@same").its("request.headers.traceparent").should("equal", header(spans[0]));
                cy.get("@order").its("request.headers.traceparent").should("equal", header(spans[1]));
                cy.get("@inPath").its("request.headers.traceparent").should("equal", header(spans[2]));
            });
        });
    });

    it("Keeps the trace header the page sends itself, and adds one to a Request object and to XMLHttpRequest", () => {
        startNetwork({ propagateTraceHeaders: true, propagateTargets: ["api.example.com"] }, () => {
            const own = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
            cy.wrap(null).then(() => fetch(API + "/orders/42?token=abc", { headers: { traceparent: own } })).then(() => fetch(new Request(API + "/orders/42?token=abc2", { headers: { "X-Own": "kept" } })))
                .then(() => xhrRequest("GET", API + "/orders/42?token=abc3"));
            cy.get("@order.all").should("have.length", 3).then((calls) => {
                const headers = calls.map((call) => call.request.headers);
                expect(headers[0].traceparent).to.equal(own);
                expect(headers[1]["x-own"]).to.equal("kept");
                expect(headers[1].traceparent).to.match(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
                expect(headers[2].traceparent).to.match(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
            });
        });
    });

    it("Changes nothing else about a request it adds the trace header to", () => {
        startNetwork({ propagateTraceHeaders: true }, () => {
            const own = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";
            cy.intercept("**/otel-same-origin/**", { statusCode: 200, body: "ok" }).as("same").then(() => fetch(new Request("/otel-same-origin/private", { referrerPolicy: "no-referrer" })))
                .then(() => fetch("/otel-same-origin/inherited", Object.create({ method: "PUT", body: "x" })))
                .then(() => fetch("/otel-same-origin/as-request", new Request("/ignored", { method: "DELETE", headers: { "X-Own": "kept" } })))
                .then(() => xhrRequest("GET", "/otel-same-origin/xhr", (xhr) => xhr.setRequestHeader("Traceparent", own)));
            cy.get("@same.all").should("have.length", 4).then((calls) => {
                const requests = calls.map((call) => call.request);
                expect(requests.map((request) => request.method)).to.deep.equal(["GET", "PUT", "DELETE", "GET"]);
                expect(requests[0].headers).to.not.have.property("referer");
                expect(requests[1].body).to.equal("x");
                expect(requests[2].headers["x-own"]).to.equal("kept");
                requests.slice(0, 3).forEach((request) => {
                    expect(request.headers.traceparent).to.match(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
                });
                expect(requests[3].headers.traceparent, "the page's own header").to.equal(own);
            });
        });
    });

    it("Hands the page the same answer, lets it cancel the body, and throws what fetch throws", () => {
        startNetwork({}, () => {
            let response;
            cy.wrap(null).then(() => fetch(API + "/orders/42?token=abc")).then((given) => {
                response = given;
                expect(response).to.be.an.instanceOf(Response);
                expect(response.bodyUsed, "the body read by the SDK").to.equal(false);
                // a body that was also copied for the SDK would not be released by this
                return response.body.cancel();
            }).then(() => fetch("http://[invalid").then(() => "taken", (error) => error.name)).then((outcome) => {
                expect(outcome).to.equal("TypeError");
                return fetch(API + "/orders/42?token=abc", { mode: "no-cors" });
            }).then((opaque) => {
                expect(opaque.type).to.equal("opaque");
                Countly.otel.flush();
            });
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.map((span) => [span.status.code, span.attributes["http.response.status_code"]])).to.deep.equal([[undefined, 200], [undefined, undefined]]);
            });
        });
    });

    it("Records every use of one XMLHttpRequest object once", () => {
        startNetwork({}, () => {
            const xhr = new XMLHttpRequest();
            const send = (url) => new Promise((resolve) => {
                xhr.open("GET", url);
                xhr.onload = resolve;
                xhr.send();
            });
            cy.wrap(null).then(() => send(API + "/orders/42?token=abc")).then(() => send(API + "/orders/42?token=abc&again=1")).then(() => {
                Countly.otel.flush();
            });
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.map((span) => span.attributes["url.full"])).to.deep.equal([API + "/orders/42?token=REDACTED", API + "/orders/42?token=REDACTED&again=1"]);
            });
        });
    });

    it("Records both requests of an XMLHttpRequest object that is used again as soon as it has its answer", () => {
        startNetwork({}, () => {
            cy.wrap(null).then(() => new Promise((resolve) => {
                const xhr = new XMLHttpRequest();
                let answers = 0;
                xhr.onload = () => {
                    if (++answers === 2) {
                        resolve();
                        return;
                    }
                    xhr.open("GET", API + "/orders/42?token=abc&again=1");
                    xhr.send();
                };
                xhr.open("GET", API + "/orders/42?token=abc");
                xhr.send();
            })).then(() => Countly.otel.flush());
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.map((span) => [span.attributes["http.response.status_code"], span.events.length])).to.deep.equal([[200, 0], [200, 0]]);
            });
        });
    });

    it("Puts fetch and XMLHttpRequest back at the end, and leaves alone what another script put around them", () => {
        // the SDK of the test before still runs, and watches them
        Countly.halt();
        const originals = [window.fetch, XMLHttpRequest.prototype.open, XMLHttpRequest.prototype.send];
        startNetwork({}, (server) => {
            expect(window.fetch).not.to.equal(originals[0]);
            Countly.halt();
            expect([window.fetch, XMLHttpRequest.prototype.open, XMLHttpRequest.prototype.send]).to.deep.equal(originals);
            hp.haltAndClearStorage(() => {
                Countly.init({ app_key: APP_KEY, url: server, test_mode: true, otel: { autoInstrument: networkOnly } });
                const watched = window.fetch;
                const ofAnotherScript = function () {
                    return watched.apply(this, arguments);
                };
                window.fetch = ofAnotherScript;
                Countly.halt();
                expect(window.fetch, "the other script's function").to.equal(ofAnotherScript);
                cy.wrap(null).then(() => fetch(API + "/orders/42?token=abc")).then((response) => {
                    expect(response.status, "still working after halt").to.equal(200);
                    window.fetch = originals[0];
                });
            });
        });
    });
});
