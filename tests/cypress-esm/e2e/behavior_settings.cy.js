/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of the legacy tests/cypress/e2e/behavior_settings.cy.js FILTER
// cases. Drives the modern createClient() directly (no shim). SBS is injected via
// the `behaviorSettings: { c: {...} }` bootstrap — the only cypress-esm SBS-injection
// convention (sdk_behavior.cy.js / internal_limits.cy.js); there is no
// fake_request_handler in this harness. A FAILING transport (alwaysOk:false) keeps
// drained requests in the queue so the folded events/user_details can be read back.
//
// Adds coverage the legacy spec lacks: eb/ew applied to INTERNAL [CLY]_* events
// (the chokepoint fix), and eb/ew + upb/upw both-lists precedence (blacklist wins).
// Content-zone czi/ecz/rcz parity is covered by unit tests
// (tests/unit/plugins/browser/content-sbs.test.js) — the legacy behavior_settings
// spec has no content-zone cases.
import { createClient, metrics, events, views, users, content } from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

let client, transport;
function initWithBehavior(settings) {
    transport = fakeTransport({ alwaysOk: false });   // fail → requests stay queued (legacy queue-retention)
    client = createClient({
        appKey: hp.appKey,
        url: "https://hey.some.ly",
        transport,
        behaviorSettings: settings,
        disableSBSUpdates: true,
    }).use(metrics()).use(events()).use(views()).use(users());
    window.__cly = client;
    window.__clyTransport = transport;
}

// Style-B harness (journey tests): a response-programmable, recording transport
// (hp.createFakeRequestHandler) drives the journey_trigger_send_request drain +
// sendContentRequest flow. disableHeartbeat == legacy Countly.noHeartBeat = true;
// no disableSBSUpdates (journey tests count the server_config fetch); no testMode
// (journey drain bypasses the hold and flows through the transport, as legacy).
// content plugin is required: its EVENT_QUEUED listener matches jte and drives
// the journey drain + content request.
function initJourney(fakeTransportObj, jteKeys) {
    transport = fakeTransportObj;
    client = createClient({
        appKey: hp.appKey,
        url: "https://test.count.ly",
        transport,
        behaviorSettings: { c: { jte: jteKeys } },
        disableHeartbeat: true,
        botDetection: false,
    }).use(metrics()).use(events()).use(views()).use(users()).use(content());
    window.__cly = client;
    window.__clyTransport = transport;
}

// Collect every event key currently held — folded into the request queue (events
// ride as a JSON string) PLUS still buffered in the event queue. Mirrors the
// legacy collectEventKeysFromQueues helper.
function collectEventKeys() {
    return cy.fetch_local_request_queue().then((rq) => {
        const reqEvents = rq.filter((r) => r.events).flatMap((r) => JSON.parse(r.events));
        return cy.fetch_local_event_queue().then((eq) => reqEvents.concat(eq || []).map((e) => e.key));
    });
}

// Like collectEventKeys but returns the FULL event objects (folded into the
// request queue + still buffered), so segmentation-filter tests can read
// .segmentation. Mirrors the legacy collectEventKeysFromQueues return shape.
function collectEvents() {
    return cy.fetch_local_request_queue().then((rq) => {
        const reqEvents = rq.filter((r) => r.events).flatMap((r) => JSON.parse(r.events));
        return cy.fetch_local_event_queue().then((eq) => reqEvents.concat(eq || []));
    });
}

// Merge every user_details payload held in the request queue into one object.
function mergedUserDetails() {
    return cy.fetch_local_request_queue().then((rq) => {
        const parts = rq.filter((r) => r.user_details).map((r) => JSON.parse(r.user_details));
        return Object.assign({}, ...parts);
    });
}

describe("Behavior settings — event key filters (eb/ew)", () => {
    it("event blacklist blocks the listed key (custom)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { eb: ["blocked"] } });
            client.events.track({ key: "blocked", count: 1 });
            client.events.track({ key: "other", count: 1 });
            client.events.track({ key: "kept", count: 1 });
            cy.wait(500);
            collectEventKeys().then((keys) => {
                expect(keys).to.include("other");
                expect(keys).to.include("kept");
                expect(keys).to.not.include("blocked");
            });
        });
    });

    it("event whitelist allows only the listed key (custom)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { ew: ["kept"] } });
            client.events.track({ key: "blocked", count: 1 });
            client.events.track({ key: "other", count: 1 });
            client.events.track({ key: "kept", count: 1 });
            cy.wait(500);
            collectEventKeys().then((keys) => {
                expect(keys).to.include("kept");
                expect(keys).to.not.include("blocked");
                expect(keys).to.not.include("other");
            });
        });
    });

    it("internal [CLY]_view IS produced when no blacklist is set (guard)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({});
            client.views.track("Home");
            cy.wait(500);
            collectEventKeys().then((keys) => {
                expect(keys).to.include("[CLY]_view");
            });
        });
    });

    it("eb drops an INTERNAL [CLY]_view (chokepoint fix; legacy filters internal events too)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { eb: ["[CLY]_view"] } });
            client.views.track("Home");
            client.events.track({ key: "kept", count: 1 });
            cy.wait(500);
            collectEventKeys().then((keys) => {
                expect(keys).to.include("kept");
                expect(keys).to.not.include("[CLY]_view");
            });
        });
    });

    it("blacklist wins over whitelist when BOTH are set (legacy precedence)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { eb: ["blocked"], ew: ["only"] } });
            client.events.track({ key: "blocked", count: 1 });   // dropped by eb
            client.events.track({ key: "free", count: 1 });      // not in eb → admitted (ew ignored)
            cy.wait(500);
            collectEventKeys().then((keys) => {
                expect(keys).to.include("free");
                expect(keys).to.not.include("blocked");
            });
        });
    });
});

describe("Behavior settings — segmentation filters (sb/sw/esb/esw)", () => {
    it("global segmentation blacklist drops listed seg keys", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { sb: ["secret"] } });
            client.events.track({ key: "segtest", count: 1, segmentation: { secret: "x", keep: "y", other: "z" } });
            cy.wait(500);
            collectEvents().then((events) => {
                expect(events.length).to.be.greaterThan(0);
                const seg = events[0].segmentation;
                expect(seg).to.have.property("keep", "y");
                expect(seg).to.not.have.property("secret");
                expect(seg).to.have.property("other", "z");
            });
        });
    });

    it("global segmentation whitelist keeps only listed seg keys", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { sw: ["keep"] } });
            client.events.track({ key: "segtest", count: 1, segmentation: { secret: "x", keep: "y", other: "z" } });
            cy.wait(500);
            collectEvents().then((events) => {
                expect(events.length).to.be.greaterThan(0);
                const seg = events[0].segmentation;
                expect(seg).to.have.property("keep", "y");
                expect(seg).to.not.have.property("secret");
                expect(seg).to.not.have.property("other");
            });
        });
    });

    it("event-specific segmentation blacklist respected (scoped to the key)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { esb: { purchase: ["card"] } } });
            client.events.track({ key: "purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            client.events.track({ key: "not-purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            cy.wait(500);
            collectEvents().then((events) => {
                const seg = events.find((e) => e.key === "purchase").segmentation;
                expect(seg).to.have.property("keep", "ok");
                expect(seg).to.not.have.property("card");
                expect(seg).to.have.property("drop", "no");
                const otherSeg = events.find((e) => e.key === "not-purchase").segmentation;
                expect(otherSeg).to.have.property("card", "1111");
                expect(otherSeg).to.have.property("keep", "ok");
                expect(otherSeg).to.have.property("drop", "no");
            });
        });
    });

    it("event-specific segmentation whitelist respected (scoped to the key)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { esw: { purchase: ["keep"] } } });
            client.events.track({ key: "purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            client.events.track({ key: "not-purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            cy.wait(500);
            collectEvents().then((events) => {
                const seg = events.find((e) => e.key === "purchase").segmentation;
                expect(seg).to.have.property("keep", "ok");
                expect(seg).to.not.have.property("card");
                expect(seg).to.not.have.property("drop");
                const otherSeg = events.find((e) => e.key === "not-purchase").segmentation;
                expect(otherSeg).to.have.property("card", "1111");
                expect(otherSeg).to.have.property("keep", "ok");
                expect(otherSeg).to.have.property("drop", "no");
            });
        });
    });
});

describe("Behavior settings — user property filters (upb/upw)", () => {
    it("user property whitelist keeps only listed keys (nested custom + top-level)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { upw: ["allowed", "name"] } });
            client.users.set({ custom: { blocked: "x", allowed: "y", other: "z" }, name: "John", age: 30 });
            cy.wait(500);
            mergedUserDetails().then((ud) => {
                expect(ud.custom).to.have.property("allowed", "y");
                expect(ud.custom).to.not.have.property("blocked");
                expect(ud.custom).to.not.have.property("other");
                expect(ud).to.have.property("name", "John");
                expect(ud).to.not.have.property("age");
            });
        });
    });

    it("user property blacklist strips listed keys (nested custom + top-level)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { upb: ["blocked", "age"] } });
            client.users.set({ custom: { blocked: "x", allowed: "y", other: "z" }, name: "John", age: 30 });
            cy.wait(500);
            mergedUserDetails().then((ud) => {
                expect(ud.custom).to.have.property("allowed", "y");
                expect(ud.custom).to.have.property("other", "z");
                expect(ud.custom).to.not.have.property("blocked");
                expect(ud).to.have.property("name", "John");
                expect(ud).to.not.have.property("age");
            });
        });
    });

    it("blacklist wins over whitelist when BOTH are set (legacy precedence)", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { upb: ["email"], upw: ["organization"] } });
            client.users.set({ name: "Ada", email: "a@b.c", organization: "Acme" });
            cy.wait(500);
            mergedUserDetails().then((ud) => {
                // email blacklisted → dropped; whitelist ignored (blacklist present)
                // → name AND organization both kept.
                expect(ud).to.have.property("name");
                expect(ud).to.have.property("organization");
                expect(ud).to.not.have.property("email");
            });
        });
    });
});

describe("Journey trigger behavior settings", () => {
    // Test isolation: the content plugin renders #cly-content-iframe on a
    // successful content response and halt() does NOT remove it. A leftover
    // iframe from a prior test suppresses the next test's journey content (the
    // sendContentRequest display guard: document.getElementById(IFRAME_ID)).
    // In a real browser a page navigation clears it; within one Cypress spec the
    // DOM persists across it()s, so remove it before each journey test.
    beforeEach(() => {
        if (typeof window !== 'undefined') {
            const el = window.document.getElementById('cly-content-iframe');
            if (el) el.remove();
        }
    });

    it("journey trigger flushes the event; content NOT sent when journey send fails", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    // Fail the journey send so the content request never fires (legacy:
                    // the journey request hit the fake domain and failed).
                    if (req.functionName === "journey_trigger_send_request") {
                        return { status: 500, responseText: "Server Error" };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["journey"]);
            client.events.track({ key: "journey", count: 1 });
            cy.wait(2000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(3); // hc + sc + journey (failed)
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReq).to.be.undefined;
            });
        });
    });

    it("non-journey event stays queued when heartbeat disabled (no journey/content)", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler();
            initJourney(fakeServer.transport, []);
            client.events.track({ key: "regular", count: 1 });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.map((e) => e.key)).to.include("regular");
            });
            cy.wait(1500).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(2); // hc + sc only
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                expect(journeyReq).to.be.undefined;
                expect(contentReq).to.be.undefined;
            });
        });
    });

    it("journey trigger sends content request after event request succeeds", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"", "geo":null}' }; // empty → treated as failure → retries
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["journey_test"]);
            client.events.track({ key: "journey_test", count: 1 });
            cy.wait(4000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(6); // hc + sc + journey + 3 content attempts
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(contentReqs.length).to.equal(3);
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReq).to.exist;
                expect(requests.indexOf(contentReq)).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger retries content request up to 3 times on failure", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 500, responseText: "Server Error" };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["retry_test"]);
            client.events.track({ key: "retry_test", count: 1 });
            cy.wait(3000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(6); // hc + sc + journey + 3 content
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(3); // initial + 2 retries
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger stops retrying after a successful content response", () => {
        hp.haltAndClearStorage(() => {
            let contentRequestCount = 0;
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        contentRequestCount++;
                        if (contentRequestCount === 1) {
                            return { status: 500, responseText: "Server Error" };
                        }
                        return {
                            status: 200,
                            responseText: JSON.stringify({
                                html: "https://content.test/page?param=1",
                                geo: { p: { x: 0, y: 0, w: 100, h: 100 }, l: { x: 0, y: 0, w: 100, h: 100 } },
                            }),
                        };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["success_retry"]);
            client.events.track({ key: "success_retry", count: 1 });
            cy.wait(3000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(5); // hc + sc + journey + 2 content (fail + success)
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(2);
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger does NOT send content if the event request fails", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "journey_trigger_send_request") {
                        return { status: 500, responseText: "Server Error" };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["fail_event"]);
            client.events.track({ key: "fail_event", count: 1 });
            cy.wait(2000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(3); // hc + sc + journey (failed), no content
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(0);
            });
        });
    });

    it("journey trigger with empty content response retries correctly", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: "{}" }; // valid JSON, no html/geo → retry
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["empty_content"]);
            client.events.track({ key: "empty_content", count: 1 });
            cy.wait(3000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(6); // hc + sc + journey + 3 content retries
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(3);
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger validates request order and timing", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["order_test"]);
            client.events.track({ key: "order_test", count: 1 });
            cy.wait(1000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(4); // hc + sc + journey + 1 content (success)
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReq).to.exist;
                expect(requests.indexOf(contentReq)).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("multiple journey events trigger a single content request", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "server_config") {
                        return { status: 200, responseText: '{"c": {"jte": ["multi_journey"]}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["multi_journey"]);
            client.events.track({ key: "multi_journey", count: 1 });
            client.events.track({ key: "multi_journey", count: 1 });
            client.events.track({ key: "multi_journey", count: 1 });
            cy.wait(4000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(6); // hc + sc + 3 journey + 1 content
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const journeyReqs = requests.filter((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(journeyReqs.length).to.equal(3);
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(1);
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey content is suppressed while content is already displayed", () => {
        hp.haltAndClearStorage(() => {
            const fakeServer = hp.createFakeRequestHandler({
                onRequest(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "server_config") {
                        return { status: 200, responseText: '{"c": {"jte": ["journey_1", "journey_2"]}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                },
            });
            initJourney(fakeServer.transport, ["journey_1", "journey_2"]);
            client.events.track({ key: "journey_1", count: 1 });
            client.events.track({ key: "random", count: 1 });
            cy.wait(1000).then(() => {
                client.events.track({ key: "random", count: 1 });
                client.events.track({ key: "journey_2", count: 1 });
            });
            cy.wait(4000).then(() => {
                const requests = fakeServer.getRequests();
                expect(requests.length).to.equal(5); // hc + sc + 2 journey + 1 content
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const journeyReqs = requests.filter((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(journeyReqs.length).to.equal(2);
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(1);
                expect(requests[3]).to.equal(contentReqs[0]);
                expect(requests[4]).to.equal(journeyReqs[1]);
            });
        });
    });
});
