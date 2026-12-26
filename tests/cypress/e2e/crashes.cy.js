/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initMain() {
    Countly.init({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true
    });
}

function cause_error() {
    // eslint-disable-next-line no-undef
    undefined_function();
}

describe("Crashes tests ", () => {
    it("Checks if a caught crash is reported correctly", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.track_errors();
            try {
                cause_error();
            }
            catch (err) {
                Countly.log_error(err);
            }
            cy.wait(1000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.check_crash(rq[0], hp.appKey);
                });
            });
        });
    });

    it("Ignores a breadcrumb limit of 0 with a warning and keeps the breadcrumbs under the default limit", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode: true,
                max_breadcrumb_count: 0,
                log_listener: (message, level) => lines.push(level + " " + message)
            });
            Countly.add_log("first breadcrumb");
            Countly.add_log("second breadcrumb");
            Countly.log_error(new Error("reported with breadcrumbs"));
            expect(lines.some((line) => line.indexOf("warning [Countly] initialize, max_breadcrumb_count must be") === 0)).to.equal(true);
            cy.wait(1000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    var crash = JSON.parse(rq.filter((r) => r.crash)[0].crash);
                    expect(crash._logs).to.equal("first breadcrumb\nsecond breadcrumb");
                });
            });
        });
    });
});

/**
 * The crash objects waiting in the request queue, in the order they were recorded
 * @param {Array} rq - request queue
 * @returns {Array} crash objects
 */
function crashesIn(rq) {
    return rq.filter((r) => r.crash).map((r) => JSON.parse(r.crash));
}

describe("Crashes from uncaught errors and unhandled rejections", () => {
    beforeEach(() => {
        // the errors the page raises are for the SDK to report, not failures of the tests
        cy.on("uncaught:exception", () => false);
    });

    /**
     * Opens a page that tracks errors, makes it raise an error, and gives the crashes it queued
     * @param {Function} raise - called with the page's window to raise the error there
     * @returns {Cypress.Chainable<Array>} crash objects
     */
    function crashesAfter(raise) {
        hp.haltAndClearStorage(() => {
            cy.visit("./tests/cypress/fixtures/crash_handlers.html");
        });
        cy.window().then((win) => {
            // nothing is returned, so Cypress does not wait on a rejected promise the page leaves unhandled
            raise(win);
        });
        cy.wait(500);
        return cy.fetch_local_request_queue().then(crashesIn);
    }

    it("Reports an uncaught error as a fatal crash with the error's stack", () => {
        crashesAfter((win) => win.eval("setTimeout(function () { throw new Error('uncaught failure'); }, 0);")).then((crashes) => {
            expect(crashes).to.have.length(1);
            expect(crashes[0]._nonfatal).to.equal(false);
            expect(crashes[0]._error).to.contain("Error: uncaught failure");
        });
    });
    it("Reports an error event without an error object, as from older browsers, with its message and place", () => {
        crashesAfter((win) => win.dispatchEvent(new win.ErrorEvent("error", { message: "old browser failure", filename: "https://site.example/app.js", lineno: 12, colno: 34 }))).then((crashes) => {
            expect(crashes).to.have.length(1);
            expect(crashes[0]._nonfatal).to.equal(false);
            expect(crashes[0]._error).to.contain("old browser failure");
            expect(crashes[0]._error).to.contain("at https://site.example/app.js:12:34");
        });
    });
    it("Reports an unhandled promise rejection as a fatal crash with the reason's stack", () => {
        crashesAfter((win) => win.eval("Promise.reject(new Error('rejected failure'));")).then((crashes) => {
            expect(crashes).to.have.length(1);
            expect(crashes[0]._nonfatal).to.equal(false);
            expect(crashes[0]._error).to.contain("Unhandled rejection (reason: Error: rejected failure");
        });
    });
    it("Reports an unhandled promise rejection with a reason that is not an error as a fatal crash", () => {
        crashesAfter((win) => win.eval("Promise.reject('payment declined');")).then((crashes) => {
            expect(crashes).to.have.length(1);
            expect(crashes[0]._nonfatal).to.equal(false);
            expect(crashes[0]._error).to.contain("Unhandled rejection (reason: payment declined).");
        });
    });
});

describe("Crashes from errors given to the SDK", () => {
    it("Reports an error-like object without a stack by its name, message, file, line and column", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.log_error({ name: "PaymentError", message: "card declined", fileName: "https://site.example/pay.js", lineNumber: 42, columnNumber: 7 });
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._nonfatal).to.equal(true);
                ["PaymentError", "card declined", "https://site.example/pay.js", "42:7"].forEach((part) => {
                    expect(crashes[0]._error).to.contain(part);
                });
            });
        });
    });
    it("Puts the error's name and message before a stack that lacks them, as Firefox and Safari give it, and keeps a stack that starts with them", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.log_error({ name: "PaymentError", message: "card declined", stack: "pay@https://site.example/pay.js:42:7" });
            Countly.log_error({ name: "PaymentError", message: "card declined", stack: "PaymentError: card declined\n    at pay (https://site.example/pay.js:42:7)" });
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(2);
                expect(crashes[0]._error).to.equal("PaymentError: card declined\npay@https://site.example/pay.js:42:7");
                expect(crashes[1]._error).to.equal("PaymentError: card declined\n    at pay (https://site.example/pay.js:42:7)");
            });
        });
    });
    it("Reports a text given as the error as it is", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.log_error("checkout failed: timeout");
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._error).to.equal("checkout failed: timeout");
            });
        });
    });
    it("Sends each crash with the breadcrumbs recorded since the previous crash, oldest first, and with its custom segments", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.add_log("opened cart");
            Countly.add_log("applied coupon");
            Countly.log_error(new Error("checkout failure"), { plan: "pro" });
            Countly.add_log("retried payment");
            Countly.log_error(new Error("payment failure"));
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(2);
                expect(crashes[0]._logs).to.equal("opened cart\napplied coupon");
                expect(crashes[0]._custom).to.deep.equal({ plan: "pro" });
                expect(crashes[1]._logs).to.equal("retried payment");
            });
        });
    });
    it("Sends a crash as the crash filter changes it, and drops it when the filter returns nothing", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode: true,
                crash_filter_callback: (crash) => {
                    if (crash._error.indexOf("ignore me") !== -1) {
                        return null;
                    }
                    crash._custom = { filtered: "yes" };
                    return crash;
                }
            });
            Countly.log_error("ignore me please");
            Countly.log_error("keep me");
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._error).to.equal("keep me");
                expect(crashes[0]._custom).to.deep.equal({ filtered: "yes" });
            });
        });
    });
    it("Drops the crash and logs an error when the crash filter throws, without throwing into the site's code", () => {
        hp.haltAndClearStorage(() => {
            var logs = [];
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode: true,
                log_listener: (message, level) => logs.push({ level: level, message: message }),
                crash_filter_callback: (crash) => {
                    if (crash._error.indexOf("break the filter") !== -1) {
                        throw new Error("filter failed");
                    }
                    return crash;
                }
            });
            var thrown = null;
            try {
                Countly.log_error("break the filter");
            }
            catch (error) {
                thrown = error;
            }
            expect(thrown).to.equal(null);
            expect(logs.some((entry) => entry.level === "error" && entry.message.indexOf("filter failed") !== -1)).to.equal(true);
            Countly.log_error("keep me");
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._error).to.equal("keep me");
            });
        });
    });
    it("Drops the crash when the crash filter gives back a crash that JSON cannot encode, without throwing into the site's code", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: "TEST_APP_KEY",
                url: "https://your.domain.count.ly",
                test_mode: true,
                crash_filter_callback: (crash) => {
                    if (crash._error.indexOf("loop") !== -1) {
                        crash._custom = { owner: crash };
                    }
                    return crash;
                }
            });
            var thrown = null;
            try {
                Countly.log_error("loop");
            }
            catch (error) {
                thrown = error;
            }
            expect(thrown).to.equal(null);
            Countly.log_error("keep me");
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._error).to.equal("keep me");
            });
        });
    });
});

describe("Crash name, type and view", () => {
    function initWithViews(extra) {
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: "TEST_APP_KEY",
            url: "https://your.domain.count.ly",
            test_mode: true,
            test_mode_eq: true
        }, extra || {}));
    }

    it("Sends the error's message as _name, its type as _type and the ID of the current view as _cvid", () => {
        hp.haltAndClearStorage(() => {
            initWithViews();
            Countly.track_pageview("checkout");
            Countly.log_error(new TypeError("card declined"));
            cy.fetch_local_request_queue().then((rq) => {
                var viewId = Countly._internals.getLocalQueues().eventQ.filter((e) => e.key === "[CLY]_view" && e.segmentation.name === "checkout")[0].id;
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(1);
                expect(crashes[0]._name).to.equal("card declined");
                expect(crashes[0]._type).to.equal("TypeError");
                expect(crashes[0]._cvid).to.equal(viewId);
            });
        });
    });

    it("Leaves out what the error and the page do not give, and cuts a long message to the stack trace line length", () => {
        hp.haltAndClearStorage(() => {
            initWithViews({ max_stack_trace_line_length: 10 });
            Countly.log_error("a text, not an error object");
            Countly.log_error(new RangeError("a message longer than ten characters"));
            cy.fetch_local_request_queue().then((rq) => {
                var crashes = crashesIn(rq);
                expect(crashes).to.have.length(2);
                expect(crashes[0]).to.not.have.any.keys("_name", "_type", "_cvid");
                expect(crashes[1]._name).to.equal("a message ");
                expect(crashes[1]._type).to.equal("RangeError");
                expect(crashes[1]).to.not.have.property("_cvid");
            });
        });
    });
});

describe("The mark for the crash fields that the crash filter changed (_ob)", () => {
    // records an error with a filter and gives the crash that waits in the queue
    function crashWith(filter) {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true, crash_filter_callback: filter });
            Countly.add_log("breadcrumb");
            Countly.log_error(new TypeError("failure"), { plan: "gold" });
        });
        return cy.fetch_local_request_queue().then((rq) => crashesIn(rq)[0]);
    }

    var changes = {
        1: (crash) => { crash._nonfatal = false; },
        2: (crash) => { delete crash._resolution; },
        4: (crash) => { crash._logs = "other"; },
        8: (crash) => { crash._custom.plan = "silver"; },
        16: (crash) => { crash._error = "other"; },
        32: (crash) => { crash._type = "Other"; },
        64: (crash) => { crash._name = "other"; },
        25: (crash) => { crash._nonfatal = false; delete crash._custom; crash._error = "other"; }
    };
    Object.keys(changes).forEach((mark) => {
        it("is " + mark + " for " + changes[mark].toString().replace(/\s+/g, " ").replace(/^.*?\{ (.*) \}$/, "$1"), () => {
            crashWith((crash) => {
                changes[mark](crash);
                return crash;
            }).then((crash) => expect(crash._ob).to.equal(Number(mark)));
        });
    });

    it("is 0 for a filter that changes nothing, and without a filter", () => {
        crashWith((crash) => Object.assign({}, crash)).then((crash) => {
            expect(crash._ob).to.equal(0);
            expect(crash._custom).to.deep.equal({ plan: "gold" });
        });
        crashWith(undefined).then((crash) => expect(crash._ob).to.equal(0));
    });

    [true, false, null, undefined, "yes", 1].forEach((answer) => {
        it("is not needed when the filter answers " + answer + ", which drops the crash, as true does in the other Countly SDKs", () => {
            hp.haltAndClearStorage(() => {
                Countly.init({ app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true, crash_filter_callback: () => answer });
                Countly.log_error(new TypeError("failure"));
                cy.fetch_local_request_queue().then((rq) => {
                    expect(crashesIn(rq)).to.deep.equal([]);
                });
            });
        });
    });
});

describe("The size of a crash report", () => {
    it("has at most 20,000 characters of error text, whatever the stack trace limits allow", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: hp.appKey, url: "https://your.domain.count.ly", test_mode: true, max_stack_trace_lines_per_thread: 1000, max_stack_trace_line_length: 1000 });
            var stack = [];
            for (var i = 0; i < 100; i++) {
                stack.push("x".repeat(500));
            }
            Countly.log_error({ stack: stack.join("\n") });
            cy.fetch_local_request_queue().then((rq) => {
                expect(crashesIn(rq)[0]._error).to.equal(stack.join("\n").slice(0, 20000));
            });
        });
    });
});
