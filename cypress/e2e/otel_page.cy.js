/* eslint-disable require-jsdoc */
// The bundle of the OpenTelemetry build on real pages and in a web worker: what autoInstrument records there, what it
// changes on the page, and what still arrives when the page is left.
const { recordsOf, requestsOf, waitForRecords, waitForRequests } = require("../support/otel_helper");

const nothing = { documentLoad: false, spaNavigation: false, instrumentFetch: false, instrumentXhr: false, webVitals: false, captureErrors: false, deviceMetrics: false };

/**
 * Opens a test page with the SDK on it
 * @param {string} page - a page of cypress/fixtures
 * @param {Object} otel - the otel option
 * @param {Function} test - called with the page's window and the server's URL
 */
function openPage(page, otel, test) {
    cy.task("otlpStart").then((server) => {
        const query = "?server=" + encodeURIComponent(server) + "&otel=" + encodeURIComponent(JSON.stringify(otel));
        cy.visit("./cypress/fixtures/" + page + query);
        cy.window().then((win) => test(win, server));
    });
}

/**
 * Leaves the test page
 */
function leavePage() {
    cy.visit("./cypress/fixtures/base.html");
}

/**
 * Makes a page tell that it is hidden, as when the visitor changes the tab
 * @param {Window} win - the page's window
 */
function hide(win) {
    Object.defineProperty(win.document, "visibilityState", { configurable: true, get: () => "hidden" });
    win.document.dispatchEvent(new win.Event("visibilitychange", { bubbles: true }));
}

describe("The OpenTelemetry bundle on a page", () => {
    before(() => {
        cy.task("otelBundle", null, { timeout: 300000 });
    });
    after(() => {
        cy.task("otlpStop");
    });

    it("Records the page load, web vitals, errors and the device with autoInstrument: true, and sends the rest when the page is left", () => {
        // the errors are the page's own, on purpose
        cy.on("uncaught:exception", () => false);
        openPage("otel_page.html", { autoInstrument: true }, (win) => {
            cy.get("#buy").click();
            cy.wrap(null).then(() => {
                win.setTimeout(() => {
                    throw new win.TypeError("broken on purpose");
                }, 0);
                win.Promise.reject(new win.RangeError("rejected on purpose"));
            });
            waitForRecords("logs", 2).then((lines) => {
                const read = lines.map((line) => [line.eventName, line.severityNumber, line.body, line.attributes["exception.type"], line.attributes["url.path"]]).sort((a, b) => (a[2] > b[2] ? 1 : -1));
                expect(read).to.deep.equal([
                    ["exception", 17, "broken on purpose", "TypeError", win.location.pathname],
                    ["exception", 17, "rejected on purpose", "RangeError", win.location.pathname]
                ]);
                lines.forEach((line) => expect(line.attributes["exception.stacktrace"]).to.be.a("string"));
            });
        });
        leavePage();
        waitForRecords("metrics", (points) => points.some((point) => point.name === "browser.web_vital.lcp")).then((points) => {
            const names = points.map((point) => point.name);
            ["browser.web_vital.fcp", "browser.web_vital.lcp", "browser.web_vital.ttfb", "device.cpu.logical_count"].forEach((name) => {
                expect(names.filter((other) => other === name).length, name).to.equal(1);
            });
            points.filter((point) => point.name.indexOf("browser.web_vital.") === 0).forEach((point) => {
                expect(point.type).to.equal("gauge");
                expect(point.unit).to.equal(point.name === "browser.web_vital.cls" ? "1" : "ms");
                expect(point.value).to.be.at.least(0);
                expect(["good", "needs-improvement", "poor"]).to.include(point.attributes["browser.web_vital.rating"]);
                expect(point.attributes["url.path"]).to.contain("otel_page.html");
            });
        });
        waitForRecords("traces", 1).then((spans) => {
            expect(spans.map((span) => [span.name, span.kind])).to.deep.equal([["document_load", 1]]);
            expect(spans[0].attributes["url.full"]).to.contain("/cypress/fixtures/otel_page.html");
            expect(spans[0].attributes["user_agent.original"]).to.be.a("string");
            expect(spans[0].resource["device.id"]).to.equal("page-device");
            expect(Number(spans[0].endTimeUnixNano)).to.be.above(Number(spans[0].startTimeUnixNano));
            const times = spans[0].events.map((event) => Number(event.timeUnixNano));
            expect(spans[0].events.map((event) => event.name)).to.include("domInteractive");
            times.forEach((time) => expect(time).to.be.within(Number(spans[0].startTimeUnixNano), Number(spans[0].endTimeUnixNano)));
        });
    });

    it("Files each web vital under the page that loaded, also when the visitor has moved on inside the app", () => {
        openPage("otel_page.html", { autoInstrument: Object.assign({}, nothing, { webVitals: true }) }, (win) => {
            cy.get("#buy").click();
            cy.wrap(null).then(() => win.history.pushState({}, "", "/moved/on"));
        });
        leavePage();
        waitForRecords("metrics", (points) => points.some((point) => point.name === "browser.web_vital.lcp")).then((points) => {
            const paths = points.filter((point) => point.name.indexOf("browser.web_vital.") === 0).map((point) => point.attributes["url.path"]);
            expect(paths.length).to.be.at.least(3);
            paths.forEach((path) => expect(path).to.contain("otel_page.html"));
        });
    });

    it("Records nothing automatically without autoInstrument, and then changes no function of the page", () => {
        openPage("otel_page.html", {}, (win) => {
            expect([win.setTimeout === win.before.setTimeout, win.EventTarget.prototype.addEventListener === win.before.addEventListener, win.Promise === win.before.Promise, win.fetch === win.before.fetch, win.XMLHttpRequest.prototype.open === win.before.open, win.history.pushState === win.before.pushState]).to.deep.equal([true, true, true, true, true, true]);
            const added = Object.getOwnPropertyNames(win).filter((name) => win.before.globals.indexOf(name) === -1);
            expect(added.sort(), "globals of the SDK and of the test page").to.deep.equal(["Countly", "before", "logLines"]);
            expect(win.Zone, "zone.js").to.equal(undefined);
            win.fetch("base.html");
            win.Countly.otel.startSpan("of the app").end();
            win.Countly.otel.flush();
            waitForRecords("traces", 1).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["of the app"]);
            });
        });
    });

    ["countly_otel_umd.js", "countly_umd.js"].forEach((later) => {
        it("Keeps the otel option when " + later + " loads after it, before init", () => {
            cy.task("otlpStart").then((server) => {
                cy.visit("./cypress/fixtures/base.html");
                cy.window().then((win) => {
                    const load = (file) => new Promise((resolve, reject) => {
                        const script = win.document.createElement("script");
                        script.onload = resolve;
                        script.onerror = reject;
                        script.src = "../../dist/" + file;
                        win.document.head.appendChild(script);
                    });
                    return load("countly_otel_umd.js").then(() => load(later + "?again")).then(() => {
                        const init = (key, otel) => win.Countly.init({ app_key: key, url: server, device_id: "d", test_mode: true, otel });
                        init("ON", { resourceAttributes: { "service.name": "shop" } });
                        const off = init("OFF", false);
                        expect(off.otel.isActive()).to.equal(false);
                        win.Countly.otel.startSpan("a").end();
                        return win.Countly.otel.flush();
                    });
                });
                waitForRecords("traces", 1).then((spans) => {
                    expect(spans.map((span) => [span.name, span.resource["service.name"]])).to.deep.equal([["a", "shop"]]);
                });
            });
        });
    });

    it("Records the load of a page rendered ahead only once it is visited", () => {
        cy.task("otlpStart").then((server) => {
            let isAhead = true;
            const otel = { autoInstrument: Object.assign({}, nothing, { documentLoad: true }) };
            cy.visit("./cypress/fixtures/otel_page.html?server=" + encodeURIComponent(server) + "&otel=" + encodeURIComponent(JSON.stringify(otel)), {
                onBeforeLoad: (win) => Object.defineProperty(win.document, "prerendering", { configurable: true, get: () => isAhead })
            });
            cy.wait(300);
            cy.window().then((win) => {
                win.Countly.otel.startSpan("ahead").end();
                return win.Countly.otel.flush().then(() => {
                    isAhead = false;
                    win.document.dispatchEvent(new win.Event("prerenderingchange"));
                });
            });
            cy.wait(100);
            cy.window().then((win) => win.Countly.otel.flush());
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.map((span) => span.name)).to.deep.equal(["ahead", "document_load"]);
            });
        });
    });

    it("Never loads zone.js, also with everything on", () => {
        openPage("otel_page.html", { autoInstrument: { longTasks: true, resourceTiming: true, userInteractions: true, propagateTraceHeaders: true } }, (win) => {
            expect(win.Zone).to.equal(undefined);
            expect([win.setTimeout === win.before.setTimeout, win.EventTarget.prototype.addEventListener === win.before.addEventListener, win.Promise === win.before.Promise]).to.deep.equal([true, true, true]);
        });
    });

    it("Leaves a failed fetch that nothing handles to be reported as unhandled, and records it itself", () => {
        cy.on("uncaught:exception", () => false);
        openPage("otel_page.html", { autoInstrument: Object.assign({}, nothing, { instrumentFetch: true, captureErrors: true }) }, (win) => {
            const reported = [];
            win.addEventListener("unhandledrejection", (event) => reported.push(event.reason.name));
            win.fetch("http://localhost:1/");
            cy.wrap(reported).should("deep.equal", ["TypeError"]).then(() => win.Countly.otel.flush());
            waitForRecords("logs", 1).then((lines) => {
                expect(lines.map((line) => line.attributes["exception.type"])).to.deep.equal(["TypeError"]);
            });
        });
    });

    it("Records a route change for a new path and for a new route in the fragment, and not for anything else", () => {
        openPage("otel_page.html", { autoInstrument: Object.assign({}, nothing, { spaNavigation: true }) }, (win) => {
            const nextFrames = () => new Promise((resolve) => win.requestAnimationFrame(() => win.setTimeout(resolve, 50)));
            cy.wrap(null).then(() => {
                win.history.pushState({}, "", "/orders/1?token=abc");
                return nextFrames();
            }).then(() => {
                win.history.replaceState({}, "", "/orders/1?page=2");
                win.location.hash = "section";
                return nextFrames();
            }).then(() => {
                win.location.hash = "#/cart";
                return nextFrames();
            }).then(() => {
                win.Countly.otel.flush();
            });
            waitForRecords("traces", 2).then((spans) => {
                expect(spans.map((span) => [span.name, span.kind, span.attributes["url.path"], span.attributes["url.full"].slice(win.location.origin.length)])).to.deep.equal([
                    ["route_change", 1, "/orders/1", "/orders/1?token=REDACTED"],
                    ["route_change", 1, "/orders/1", "/orders/1?page=2#/cart"]
                ]);
            });
        });
    });

    it("Records clicks and resources only when asked to, without the text of an element", () => {
        openPage("otel_page.html", { autoInstrument: Object.assign({}, nothing, { userInteractions: true, resourceTiming: true }) }, (win) => {
            cy.get("#buy").click();
            cy.wait(200).then(() => {
                win.Countly.otel.flush();
            });
            waitForRecords("traces", (spans) => spans.some((span) => span.name === "click")).then((spans) => {
                const clicks = spans.filter((span) => span.name === "click");
                expect(clicks.map((span) => span.attributes)).to.deep.equal([{ "url.path": win.location.pathname, "browser.element.tag_name": "button", "browser.element.id": "buy" }]);
                const scripts = spans.filter((span) => span.name === "resource script").map((span) => span.attributes["url.full"].split("/").pop());
                expect(scripts).to.include("countly_otel_umd.js");
            });
            cy.task("otlpRequests").then((requests) => {
                const bodies = requests.filter((request) => request.path.indexOf("/v2/v1/") === 0).map((request) => request.body).join();
                expect(bodies.indexOf("Ann"), "the text of the button").to.equal(-1);
                expect(bodies.indexOf("not for telemetry"), "its data attribute").to.equal(-1);
            });
        });
    });

    it("Delivers what fits in the browser's space for requests of a page that is gone, when more than 64 KiB wait", () => {
        openPage("otel_page.html", {}, (win) => {
            for (let i = 0; i < 300; i++) {
                win.Countly.otel.startSpan("s" + i, { attributes: { text: "x".repeat(500) } }).end();
            }
            win.Countly.otel.emitLog("an error before the end", { severity: "error" });
        });
        leavePage();
        waitForRecords("logs", 1).then((lines) => {
            expect(lines.map((line) => line.body)).to.deep.equal(["an error before the end"]);
        });
        waitForRecords("traces", 30).then((spans) => {
            expect(spans.length, "spans that arrived").to.be.at.least(30);
            expect(new Set(spans.map((span) => span.spanId)).size, "each once").to.equal(spans.length);
        });
    });

    it("Delivers everything when a page with more than 64 KiB is only hidden, and goes on when it is shown again", () => {
        openPage("otel_page.html", {}, (win) => {
            for (let i = 0; i < 300; i++) {
                win.Countly.otel.startSpan("s" + i, { attributes: { text: "x".repeat(500) } }).end();
            }
            win.Countly.otel.recordMetric("m", 1);
            hide(win);
            waitForRecords("traces", 300).then((spans) => {
                expect(new Set(spans.map((span) => span.name)).size).to.equal(300);
                expect(spans.length).to.equal(300);
            });
            waitForRecords("metrics", 1).then(() => {
                delete win.document.visibilityState;
                win.dispatchEvent(new win.PageTransitionEvent("pageshow", { persisted: true }));
                win.Countly.otel.startSpan("after the return").end();
                win.Countly.otel.flush();
            });
            waitForRecords("traces", 301).then((spans) => {
                expect(spans[300].name).to.equal("after the return");
            });
        });
    });

    it("Works under a strict content security policy without violating it", () => {
        openPage("otel_csp.html", { autoInstrument: true }, (win) => {
            win.Countly.otel.startSpan("a").end();
            win.Countly.otel.flush();
            waitForRecords("traces", (spans) => spans.some((span) => span.name === "a")).then((spans) => {
                expect(spans.filter((span) => span.name === "a").length).to.equal(1);
                expect(win.violations).to.deep.equal([]);
            });
        });
    });

    it("Starts its timers, listeners and requests outside the zones of zone.js", () => {
        let withoutTelemetry;
        openPage("otel_zone.html", false, (win) => {
            withoutTelemetry = win.zoned.slice();
        });
        openPage("otel_zone.html", { autoInstrument: { longTasks: true, resourceTiming: true, userInteractions: true } }, (win) => {
            win.runInApp(() => {
                // the note of a timer of the app shows that the page notes them
                win.setTimeout(() => {}, 0);
                win.Countly.otel.startSpan("a").end();
                win.history.pushState({}, "", "/orders/1");
                win.Countly.otel.flush();
            });
            cy.get("#buy").click();
            waitForRecords("traces", (spans) => ["a", "route_change"].every((name) => spans.some((span) => span.name === name))).then(() => {
                expect(win.zoned.join(", "), "started in the zone of the app").to.equal(withoutTelemetry.concat("setTimeout").join(", "));
            });
        });
    });

    it("Works in a web worker, requests included", () => {
        cy.task("otlpStart").then((server) => {
            const worker = new Worker("../../test_workers/otel_worker.js");
            const answers = [];
            worker.onmessage = (event) => answers.push(event.data);
            worker.postMessage({ server, request: server + "/of-the-worker" });
            waitForRequests((requests) => requestsOf(requests, "traces").length > 0 && requestsOf(requests, "logs").length > 0).then((requests) => {
                worker.terminate();
                const spans = recordsOf(requests, "traces");
                expect(spans.map((span) => span.name).sort()).to.deep.equal(["GET /of-the-worker", "in the worker"]);
                expect(spans[0].resource["service.name"]).to.equal("worker");
                expect(spans[0].resource["device.id"]).to.equal("worker-device");
                expect(recordsOf(requests, "logs").map((line) => line.body)).to.deep.equal(["from the worker"]);
            });
        });
    });
});
