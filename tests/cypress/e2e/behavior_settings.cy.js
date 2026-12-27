/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

function initWithBehavior(settings) {
    Countly.init({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://example.count.ly",
        debug: true,
        test_mode: true,
        behavior_settings: settings
    });
}

function collectEventKeysFromQueues() {
    return cy.fetch_local_request_queue().then((rq) => {
        const reqEvents = rq
            .filter((r) => r.events)
            .flatMap((r) => JSON.parse(r.events));
        return cy.fetch_local_event_queue().then((eq) => {
            return reqEvents.concat(eq || []);
        });
    });
}

describe("Behavior settings filters", () => {
    it("event blacklist blocks", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { eb: ["blocked"] } });
            Countly.add_event({ key: "blocked", count: 1 });
            Countly.add_event({ key: "other", count: 1 });
            Countly.add_event({ key: "kept", count: 1 });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                const keys = events.map((e) => e.key);
                expect(keys).to.include("other");
                expect(keys).to.include("kept");
                expect(keys).to.not.include("blocked");
            });
        });
    });

    it("event whitelist allows only listed", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { ew: ["kept"] } });
            Countly.add_event({ key: "blocked", count: 1 });
            Countly.add_event({ key: "other", count: 1 });
            Countly.add_event({ key: "kept", count: 1 });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                const keys = events.map((e) => e.key);
                expect(keys).to.include("kept");
                expect(keys).to.not.include("blocked");
                expect(keys).to.not.include("other");
            });
        });
    });

    it("event whitelist leaves the SDK's own events alone", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { ew: ["kept"] } });
            Countly.track_pageview("filtered_page");
            Countly.add_event({ key: "other", count: 1 });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                const keys = events.map((e) => e.key);
                expect(keys).to.include("[CLY]_view");
                expect(keys).to.not.include("other");
            });
        });
    });

    it("segmentation whitelist leaves the SDK's own events alone", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { sw: ["keep"] } });
            Countly.track_pageview("filtered_page");
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                const view = events.filter((e) => e.key === "[CLY]_view")[0];
                expect(view.segmentation.name).to.equal("filtered_page");
            });
        });
    });

    it("event and segmentation filters leave the content's own events alone", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://your.domain.count.ly",
                debug: true,
                test_mode_eq: true,
                behavior_settings: { c: { ew: ["kept"], sw: ["keep"] } },
                fake_request_handler: (req) => {
                    if (req.params && req.params.method === "queue") {
                        return { status: 200, responseText: JSON.stringify({ html: "https://your.domain.count.ly/_external/content?id=1", geo: { l: { x: 0, y: 0, w: 100, h: 100 }, p: { x: 0, y: 0, w: 100, h: 100 } } }) };
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.content.enterContentZone();
            hp.waitForContentZone(() => !!document.getElementById("cly-content-iframe"), "content is shown").then(() => {
                var frame = document.getElementById("cly-content-iframe");
                expect(frame, "content is shown").to.exist;
                window.dispatchEvent(new MessageEvent("message", { data: { event: [{ key: "[CLY]_content_shown", segmentation: { content_id: "c1" } }, { key: "banner_click", segmentation: { keep: 1 } }] }, origin: "https://your.domain.count.ly", source: frame.contentWindow }));
                var queued = Countly._internals.getEventQueue();
                var shown = queued.filter((e) => e.key === "[CLY]_content_shown");
                expect(shown, "the content's own event").to.have.length(1);
                expect(shown[0].segmentation).to.include({ content_id: "c1" });
                expect(queued.filter((e) => e.key === "banner_click"), "a custom event the content sends is still filtered").to.have.length(0);
                frame.remove();
            });
        });
    });

    it("global segmentation blacklist/whitelist applied", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { sb: ["secret"] } });
            Countly.add_event({ key: "segtest", count: 1, segmentation: { secret: "x", keep: "y", other: "z" } });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                expect(events.length).to.be.greaterThan(0);
                const seg = events[0].segmentation;
                expect(seg).to.have.property("keep", "y");
                expect(seg).to.not.have.property("secret");
                expect(seg).to.have.property("other", "z");
            });
        });
    });

    it("global segmentation whitelist applied", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { sw: ["keep"] } });
            Countly.add_event({ key: "segtest", count: 1, segmentation: { secret: "x", keep: "y", other: "z" } });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
                expect(events.length).to.be.greaterThan(0);
                const seg = events[0].segmentation;
                expect(seg).to.have.property("keep", "y");
                expect(seg).to.not.have.property("secret");
                expect(seg).to.not.have.property("other");
            });
        });
    });

    it("event-specific segmentation filters respected", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { esb: { purchase: ["card"] } } });
            Countly.add_event({ key: "purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            Countly.add_event({ key: "not-purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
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

    it("event-specific segmentation whitelist respected", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { esw: { purchase: ["keep"] } } });
            Countly.add_event({ key: "purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            Countly.add_event({ key: "not-purchase", count: 1, segmentation: { card: "1111", keep: "ok", drop: "no" } });
            cy.wait(200).then(() => collectEventKeysFromQueues()).then((events) => {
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

    it("user property whitelist applied", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { upw: ["allowed", "name"] } });
            Countly.user_details({ custom: { blocked: "x", allowed: "y", other: "z" }, name: "John", age: 30 });
            cy.wait(200).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    const userReq = rq.find((r) => r.user_details);
                    expect(userReq, "user_details request present").to.exist;
                    const details = JSON.parse(userReq.user_details);
                    expect(details.custom).to.have.property("allowed", "y");
                    expect(details.custom).to.not.have.property("blocked");
                    expect(details.custom).to.not.have.property("other");
                    expect(details).to.have.property("name", "John");
                    expect(details).to.not.have.property("age");
                });
            });
        });
    });
    it("user property blacklist applied", () => {
        hp.haltAndClearStorage(() => {
            initWithBehavior({ c: { upb: ["blocked", "age"] } });
            Countly.user_details({ custom: { blocked: "x", allowed: "y", other: "z" }, name: "John", age: 30 });
            cy.wait(200).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    const userReq = rq.find((r) => r.user_details);
                    expect(userReq, "user_details request present").to.exist;
                    const details = JSON.parse(userReq.user_details);
                    expect(details.custom).to.have.property("allowed", "y");
                    expect(details.custom).to.have.property("other", "z");
                    expect(details.custom).to.not.have.property("blocked");
                    expect(details).to.have.property("name", "John");
                    expect(details).to.not.have.property("age");
                });
            });
        });
    });
});

describe("Journey trigger behavior settings", () => {
    it("journey trigger flushes event without heartbeat", () => {
        hp.haltAndClearStorage(() => {
            Countly.noHeartBeat = true;
            initWithBehavior({ c: { jte: ["journey"] } });
            Countly.add_event({ key: "journey", count: 1 });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.length).to.equal(0); // moved out by journey trigger
            });
            cy.fetch_local_request_queue().then((rq) => {
                const eventReq = rq.find((r) => r.events);
                expect(eventReq).to.exist;
                const events = JSON.parse(eventReq.events);
                expect(events.map((e) => e.key)).to.include("journey");
                cy.wait(2000).then(() => {
                    var requests = Countly._internals.testingGetRequests();
                    expect(requests.length).to.equal(3); // hc and sc and journey event
                    const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request")); // journey event
                    const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                    const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                    const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                    expect(healthReq).to.exist;
                    expect(sbsReq).to.exist;
                    expect(journeyReq).to.exist;
                    expect(contentReq).to.be.undefined; // as journey request will fail
                });
            });
        });
    });

    it("non-journey event stays queued when heartbeat disabled", () => {
        hp.haltAndClearStorage(() => {
            Countly.noHeartBeat = true;
            initWithBehavior({});
            Countly.add_event({ key: "regular", count: 1 });
            cy.fetch_local_event_queue().then((eq) => {
                expect(eq.map((e) => e.key)).to.include("regular");
            });
            cy.fetch_local_request_queue().then((rq) => {
                const eventReq = rq.find((r) => r.events);
                expect(eventReq).to.be.undefined;
                cy.wait(1500).then(() => {
                    var requests = Countly._internals.testingGetRequests();
                    expect(requests.length).to.equal(2);
                    const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request")); // no trigger event
                    const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                    expect(journeyReq).to.be.undefined;
                    expect(contentReq).to.be.undefined;
                });
            });
        });
    });

    it("journey trigger sends content request after event request succeeds", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    // Return success for all requests
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"", "geo":null}' }; // will be seen as failure
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["journey_test"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "journey_test", count: 1 });
            
            cy.wait(4000).then(() => {
                var requests = fakeServer.requests;
                expect(requests.length).to.equal(6); // hc and sc and journey event
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request")); // journey event
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(contentReqs.length).to.equal(3); // 3 attempts due to failure (empty content)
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
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        // Always fail content requests with 500
                        return { status: 500, responseText: 'Server Error' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["retry_test"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "retry_test", count: 1 });
            
            // Wait for retries (3 attempts with 1 second between = ~2 seconds, plus buffer)
            cy.wait(3000).then(() => {
                var requests = fakeServer.requests;
                // Expected: hc + sc + journey_event + 3 content retries = 6
                expect(requests.length).to.equal(6);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(3); // initial + 2 retries
                // Verify content requests come after journey request
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger stops retrying after successful content response", () => {
        hp.haltAndClearStorage(() => {
            var contentRequestCount = 0;
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        contentRequestCount++;
                        // Fail first request, succeed on second
                        if (contentRequestCount === 1) {
                            return { status: 500, responseText: 'Server Error' };
                        }
                        // Return valid content on second attempt
                        return { 
                            status: 200, 
                            responseText: JSON.stringify({
                                html: "https://content.test/page?param=1",
                                geo: { p: { x: 0, y: 0, w: 100, h: 100 }, l: { x: 0, y: 0, w: 100, h: 100 } }
                            })
                        };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["success_retry"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "success_retry", count: 1 });
            
            // Wait enough time that 3 retries would have happened (1 second between each)
            cy.wait(3000).then(() => {
                var requests = fakeServer.requests;
                // Expected: hc + sc + journey_event + 2 content requests (1 fail + 1 success) = 5
                expect(requests.length).to.equal(5);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(2); // first failed, second succeeded, no more retries
                // Verify content requests come after journey request
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger does not send content request if event request fails", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "journey_trigger_send_request") {
                        // Fail journey event request
                        return { status: 500, responseText: 'Server Error' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["fail_event"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "fail_event", count: 1 });
            
            cy.wait(2000).then(() => {
                var requests = fakeServer.requests;
                // Expected: hc + sc + journey_event (failed) = 3, no content requests
                expect(requests.length).to.equal(3);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(0); // no content request since event failed
            });
        });
    });

    it("journey trigger with empty response retries correctly", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        // Return valid JSON but no html/geo content (triggers retry)
                        return { status: 200, responseText: '{}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["empty_content"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "empty_content", count: 1 });
            
            // Wait for retries (3 attempts with 1 second between = ~2 seconds, plus buffer)
            cy.wait(3000).then(() => {
                var requests = fakeServer.requests;
                cy.log(requests);
                // Expected: hc + sc + journey_event + 3 content retries = 6
                expect(requests.length).to.equal(6);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(3); // 3 retries due to empty content
                // Verify content requests come after journey request
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey trigger validates request order and timing", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["order_test"]} },
                fake_request_handler: fakeServer.handler
            });
            
            Countly.add_event({ key: "order_test", count: 1 });
            
            // Wait for event and content requests (content is sent immediately after event succeeds)
            cy.wait(1000).then(() => {
                var requests = fakeServer.requests;
                // Expected: hc + sc + journey_event + 1 content (success) = 4
                expect(requests.length).to.equal(4);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const contentReq = requests.find((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReq).to.exist;
                // Verify order: journey event must come before content request
                expect(requests.indexOf(contentReq)).to.be.greaterThan(requests.indexOf(journeyReq));
            });
        });
    });

    it("journey events repeated within the gap ask for content once and leave the rest to the regular sending", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "server_config") {
                        return { status: 200, responseText: '{"c": {"jte": ["multi_journey"]}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["multi_journey"]} },
                fake_request_handler: fakeServer.handler
            });
            
            // Add multiple journey events quickly
            Countly.add_event({ key: "multi_journey", count: 1 });
            Countly.add_event({ key: "multi_journey", count: 1 });
            Countly.add_event({ key: "multi_journey", count: 1 });
            
            // Wait for processing
            cy.wait(4000).then(() => {
                var requests = fakeServer.requests;
                cy.log(requests);
                // hc + sc + the first journey event sent right away + 1 content request; the same event again within
                // its gap neither sends the queue nor asks, so the other two wait for the regular sending
                expect(requests.length).to.equal(4);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const journeyReqs = requests.filter((r) => r.functionName.includes("journey_trigger_send_request"));
                expect(journeyReqs.length).to.equal(1);
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(1);
                // Verify content request comes after journey request
                expect(requests.indexOf(contentReqs[0])).to.be.greaterThan(requests.indexOf(journeyReq));
                expect(Countly._internals.getLocalQueues().eventQ.length, "the repeated events wait for the regular sending").to.equal(2);
            });
        });
    });

    it("multiple journey events trigger content request but while content displayed ignored", () => {
        hp.haltAndClearStorage(() => {
            var fakeServer = hp.createFakeRequestHandler({
                onRequest: function(req) {
                    if (req.url.includes("/o/sdk/content")) {
                        return { status: 200, responseText: '{"html":"https://test.com", "geo":{"p":{"x":0,"y":0,"w":100,"h":100},"l":{"x":0,"y":0,"w":100,"h":100}}}' };
                    }
                    if (req.functionName === "server_config") {
                        return { status: 200, responseText: '{"c": {"jte": ["journey_1", "journey_2"]}}' };
                    }
                    return { status: 200, responseText: '{"result":"Success"}' };
                }
            });
            
            Countly.noHeartBeat = true;
            Countly.init({
                manual_session_control: true,
                app_key: hp.appKey,
                url: "https://test.count.ly",
                debug: true,
                behavior_settings: { c: { jte: ["journey_1", "journey_2"]} },
                fake_request_handler: fakeServer.handler
            });
            
            // Add multiple journey events
            Countly.add_event({ key: "journey_1", count: 1 });
            Countly.add_event({ key: "random", count: 1 });
            // content is being displayed so this trigger should be ignored
            cy.wait(1000).then(() => {
                Countly.add_event({ key: "random", count: 1 });
                Countly.add_event({ key: "journey_2", count: 1 });
            });
            
            // Wait for processing
            cy.wait(4000).then(() => {
                var requests = fakeServer.requests;
                cy.log(requests);
                // Expected: hc + sc + 2 journey_events + 1 content = 5
                expect(requests.length).to.equal(5);
                const healthReq = requests.find((r) => r.functionName.includes("[healthCheck]"));
                const sbsReq = requests.find((r) => r.functionName.includes("server_config"));
                const journeyReq = requests.find((r) => r.functionName.includes("journey_trigger_send_request"));
                const journeyReqs = requests.filter((r) => r.functionName.includes("journey_trigger_send_request"));
                expect(journeyReqs.length).to.equal(2);
                const contentReqs = requests.filter((r) => r.functionName.includes("sendContentRequest"));
                expect(healthReq).to.exist;
                expect(sbsReq).to.exist;
                expect(journeyReq).to.exist;
                expect(contentReqs.length).to.equal(1); // only 1 content request for 2 journey events
                // the health check of the page load goes out after the first heartbeat, wherever that falls among the others
                const withoutHealthCheck = requests.filter((r) => !r.functionName.includes("[healthCheck]"));
                expect(withoutHealthCheck[2]).to.equal(contentReqs[0]); // one before last request
                expect(withoutHealthCheck[3]).to.equal(journeyReqs[1]); // last request
            });
        });
    });
});

describe("Drop old request time (dort)", () => {
    /**
     * Leaves a request recorded hoursAgo hours ago in the browser's storage, as a page that could not send it did
     * @param {Number} hoursAgo - age of the request
     * @param {String} key - key of the event the request carries
     */
    function leaveRequestFrom(hoursAgo, key) {
        var ts = Date.now() - hoursAgo * 60 * 60 * 1000;
        localStorage.setItem(hp.appKey + "/cly_queue", JSON.stringify([{ app_key: hp.appKey, device_id: "visitor", t: 0, timestamp: ts, events: JSON.stringify([{ key: key, count: 1, timestamp: ts }]) }]));
    }

    /**
     * Starts the SDK with the given behavior settings and a request handler that answers with success
     * @param {Array} sent - collects the parameters of every request
     * @param {Object} settings - behavior settings
     */
    function initSending(sent, settings) {
        Countly.init({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://example.count.ly",
            device_id: "visitor",
            behavior_settings: settings,
            fake_request_handler: (req) => {
                sent.push(req.params);
                return { status: 200, responseText: "{\"result\":\"Success\"}" };
            }
        });
    }

    /**
     * Keys of the events in the sent requests, in the order they were sent
     * @param {Array} sent - parameters of the sent requests
     * @returns {Array} event keys
     */
    function sentEventKeys(sent) {
        return sent.filter((p) => p.events).reduce((all, p) => all.concat(JSON.parse(p.events).map((e) => e.key)), []);
    }

    it("drops queued requests older than dort hours instead of sending them", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            leaveRequestFrom(2, "two_hours_old");
            initSending(sent, { c: { dort: 1 } });
            Countly.add_event({ key: "fresh" });
            cy.wait(1500).then(() => {
                expect(sentEventKeys(sent)).to.deep.equal(["fresh"]);
            });
        });
    });
    it("sends queued requests younger than dort hours", () => {
        hp.haltAndClearStorage(() => {
            var sent = [];
            leaveRequestFrom(2, "two_hours_old");
            initSending(sent, { c: { dort: 3 } });
            Countly.add_event({ key: "fresh" });
            cy.wait(1500).then(() => {
                expect(sentEventKeys(sent)).to.deep.equal(["two_hours_old", "fresh"]);
            });
        });
    });
});

describe("Behavior settings values", () => {
    function initLogging(lines, options) {
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://example.count.ly",
            test_mode: true,
            test_mode_eq: true,
            log_listener: (message, level) => lines.push(level + " " + message)
        }, options));
    }

    it("Ignores invalid numeric settings with a warning and keeps the developer's values", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { queue_size: 3, behavior_settings: { c: { rqs: 0, lkl: 0, scui: 2 } } });
            for (var step = 1; step <= 5; step++) {
                Countly.user_details({ custom: { step: step } });
                Countly.userData.save();
            }
            Countly.add_event({ key: "a_key_with_some_length", count: 1 });
            cy.wait(1000).then(() => {
                var queues = hp.waitingQueues();
                expect(queues.requestQ.length, "the developer's queue size").to.equal(3);
                expect(queues.eventQ.map((e) => e.key), "the default key length").to.include("a_key_with_some_length");
                var warnings = lines.filter((line) => line.indexOf("warning [Countly] populateServerConfig, The behavior setting") === 0);
                expect(warnings.some((line) => line.indexOf("[rqs]") !== -1), "rqs ignored").to.equal(true);
                expect(warnings.some((line) => line.indexOf("[lkl]") !== -1), "lkl ignored").to.equal(true);
                expect(warnings.some((line) => line.indexOf("[scui]") !== -1), "scui of 2 hours accepted").to.equal(false);
            });
        });
    });

    it("Ignores a content zone interval below 15 seconds with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { content_zone_timer_interval: 5 });
            expect(lines.some((line) => line.indexOf("warning [Countly] initialize, content_zone_timer_interval must be") === 0)).to.equal(true);
        });
    });

    it("Ignores true/false settings with another value with a warning, and keeps the values in use", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { behavior_settings: { c: { tracking: 0, cet: 0, networking: "yes" } } });
            Countly.add_event({ key: "still_recorded" });
            cy.wait(1000).then(() => {
                expect(hp.waitingQueues().eventQ.map((e) => e.key), "tracking and custom events stay on").to.include("still_recorded");
                var warnings = lines.filter((line) => line.indexOf("warning [Countly] populateServerConfig, The behavior setting") === 0);
                ["tracking", "cet", "networking"].forEach((key) => {
                    expect(warnings.some((line) => line.indexOf("[" + key + "]") !== -1), key + " ignored").to.equal(true);
                });
            });
        });
    });

    it("Ignores a filter that is not a list with a warning", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { behavior_settings: { c: { eb: "blocked_event", esb: ["blocked_event"] } } });
            Countly.add_event({ key: "blocked_event" });
            cy.wait(1000).then(() => {
                expect(hp.waitingQueues().eventQ.map((e) => e.key)).to.include("blocked_event");
                var warnings = lines.filter((line) => line.indexOf("warning [Countly] populateServerConfig, The behavior setting") === 0);
                expect(warnings.some((line) => line.indexOf("[eb]") !== -1), "eb ignored").to.equal(true);
                expect(warnings.some((line) => line.indexOf("[esb]") !== -1), "esb ignored").to.equal(true);
            });
        });
    });

    it("Ignores ast with a value other than true or false, so the sessions stay automatic", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { manual_session_control: false, behavior_settings: { c: { ast: "yes" } } });
            cy.wait(1500).then(() => {
                expect(hp.waitingQueues().requestQ.filter((r) => r.begin_session), "the automatic session").to.have.length(1);
                expect(lines.some((line) => line.indexOf("warning [Countly] populateServerConfig, The behavior setting [ast]") === 0)).to.equal(true);
            });
        });
    });
});

describe("Automatic sessions, automatic crash reporting and the user property cache limit", () => {
    function initLogging(lines, options) {
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://example.count.ly",
            test_mode: true,
            test_mode_eq: true,
            log_listener: (message, level) => lines.push(level + " " + message)
        }, options));
    }

    function waitingWith(param) {
        return hp.waitingQueues().requestQ.filter((req) => typeof req[param] !== "undefined").length;
    }

    /**
     * Starts the SDK against a server whose behavior settings answer comes 2.5 seconds later. New requests reach the
     * queue once the client hints resolve, within a second
     * @param {Object} answer - the behavior settings answer
     * @param {Object} settings - the behavior settings given at init
     */
    function initAnsweredLater(answer, settings) {
        cy.intercept("https://test.count.ly/o/**", (req) => {
            req.reply({ delay: 2500, statusCode: 200, body: answer });
        });
        cy.intercept("https://test.count.ly/i*", { statusCode: 200, body: { result: "Success" } });
        cy.then(() => {
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", test_mode: true, behavior_settings: settings });
            Countly.track_sessions();
        });
    }

    function crashesAfterPageError(query) {
        cy.on("uncaught:exception", () => false);
        hp.haltAndClearStorage(() => {
            cy.visit("./tests/cypress/fixtures/crash_settings.html?" + query);
        });
        cy.window().then((win) => {
            win.eval("setTimeout(function () { throw new Error('page failure'); }, 0);");
        });
        cy.wait(500);
        return cy.fetch_local_request_queue().then((rq) => rq.filter((r) => r.crash).map((r) => JSON.parse(r.crash)));
    }

    it("ast on tracks the sessions without track_sessions", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { behavior_settings: { c: { ast: true } } });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "a session began at init").to.equal(1);
            });
        });
    });

    it("ast off ignores track_sessions with a warning and leaves the sessions to begin_session", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            initLogging(lines, { behavior_settings: { c: { ast: false } } });
            Countly.track_sessions();
            expect(lines.some((line) => line.indexOf("warning [Countly] track_sessions, The behavior settings turned automatic session tracking off") === 0)).to.equal(true);
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "no automatic session").to.equal(0);
                Countly.begin_session();
            });
            cy.wait(500).then(() => {
                expect(waitingWith("begin_session"), "the app's own session").to.equal(1);
            });
        });
    });

    it("A later answer that turns ast off ends the automatic session", () => {
        hp.haltAndClearStorage(() => {
            initAnsweredLater({ c: { ast: false } }, {});
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "the automatic session began").to.equal(1);
                expect(waitingWith("end_session"), "and runs").to.equal(0);
            });
            cy.window({ timeout: 8000 }).should(() => {
                expect(waitingWith("end_session"), "the answer ended it").to.equal(1);
            });
        });
    });

    it("An answer without ast gives the decision back to track_sessions", () => {
        hp.haltAndClearStorage(() => {
            initAnsweredLater({ c: {} }, { c: { ast: false } });
            cy.wait(1500).then(() => {
                expect(waitingWith("begin_session"), "ast off at init").to.equal(0);
            });
            cy.window({ timeout: 8000 }).should(() => {
                expect(waitingWith("begin_session"), "track_sessions decides again").to.equal(1);
            });
        });
    });

    it("acr on reports the page's uncaught errors without track_errors", () => {
        crashesAfterPageError("acr=true").then((crashes) => {
            expect(crashes).to.have.length(1);
            expect(crashes[0]._error).to.contain("page failure");
        });
    });

    it("acr off ignores track_errors, so the page's uncaught errors are not reported", () => {
        crashesAfterPageError("acr=false&track=true").then((crashes) => {
            expect(crashes).to.have.length(0);
        });
    });

    it("upcl saves the pending user property changes once there are that many", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            // without the heartbeat, which saves pending changes too, only the cache limit saves them
            Countly.noHeartBeat = true;
            initLogging(lines, { behavior_settings: { c: { upcl: 2 } } });
            Countly.userData.set("first", 1);
            cy.wait(1500).then(() => {
                expect(waitingWith("user_details"), "one change waits").to.equal(0);
                Countly.userData.increment("second");
            });
            cy.wait(500).then(() => {
                var details = hp.waitingQueues().requestQ.filter((req) => req.user_details).map((req) => JSON.parse(req.user_details).custom);
                expect(details).to.deep.equal([{ first: 1, second: { $inc: 1 } }]);
            });
        });
    });

    it("upcl below 1 is ignored with a warning, and the default of 100 applies", () => {
        hp.haltAndClearStorage(() => {
            var lines = [];
            Countly.noHeartBeat = true;
            initLogging(lines, { behavior_settings: { c: { upcl: 0 } } });
            Countly.userData.set("first", 1);
            Countly.userData.set("second", 2);
            expect(lines.some((line) => line.indexOf("warning [Countly] populateServerConfig, The behavior setting [upcl]") === 0)).to.equal(true);
            cy.wait(1500).then(() => {
                expect(waitingWith("user_details"), "the changes wait for save").to.equal(0);
            });
        });
    });
});

describe("A setting that the server takes out of its answer", () => {
    var answers;
    var lines;

    // inits the SDK so that each behavior settings request gets the next answer; the last one stays
    function init(options) {
        lines = [];
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://example.count.ly",
            test_mode: true,
            test_mode_eq: true,
            log_listener: (message, level) => lines.push(level + " " + message),
            fake_request_handler: (req) => {
                if (req.functionName === "server_config") {
                    return { status: 200, responseText: JSON.stringify({ v: 1, t: 1, c: answers.length > 1 ? answers.shift() : answers[0] }) };
                }
                return undefined;
            }
        }, options || {}));
    }
    // a device ID change without merge fetches the settings again
    function fetchAgain() {
        Countly.change_id("user " + answers.length, false);
    }
    function recorded() {
        return hp.waitingQueues().requestQ.filter((r) => r.events).flatMap((r) => JSON.parse(r.events)).concat(hp.waitingQueues().eventQ).map((e) => e.key);
    }

    it("goes back to the default at once", () => {
        answers = [{ eb: ["blocked"], cet: true, lkl: 5, sb: ["secret"], tracking: true }, {}];
        hp.haltAndClearStorage(() => {
            init();
            cy.wait(100).then(() => {
                Countly.add_event({ key: "blocked" });
                Countly.add_event({ key: "a_long_key", segmentation: { secret: 1 } });
                fetchAgain();
            });
            cy.wait(1500).then(() => {
                Countly.add_event({ key: "blocked" });
                Countly.add_event({ key: "a_long_key", segmentation: { secret: 1 } });
                expect(recorded().filter((key) => key.indexOf("[CLY]_") !== 0)).to.deep.equal(["a_lon", "blocked", "a_long_key"]);
                expect(hp.waitingQueues().eventQ.pop().segmentation).to.deep.equal({ secret: 1 });
            });
        });
    });

    it("goes back to what the site gave at init", () => {
        answers = [{ cr: false, lkl: 5, avt: true }, {}];
        hp.haltAndClearStorage(() => {
            init({ require_consent: true, max_key_length: 7 });
            cy.wait(100).then(() => {
                Countly.add_event({ key: "a_long_key" });
                expect(recorded()).to.include("a_lon").and.to.include("[CLY]_view");
                fetchAgain();
            });
            cy.wait(1500).then(() => {
                expect(Countly.check_consent("events"), "consent").to.equal(false);
                var before = recorded().length;
                Countly.add_event({ key: "without_consent" });
                expect(recorded().length).to.equal(before);
                Countly.add_consent("events");
                Countly.add_event({ key: "a_long_key" });
                expect(recorded().pop()).to.equal("a_long_");
            });
        });
    });

    it("lets tracking and networking start again", () => {
        answers = [{ tracking: false, networking: false }];
        hp.haltAndClearStorage(() => {
            init();
            cy.wait(100).then(() => {
                Countly.add_event({ key: "while_off" });
                Countly.user_details({ name: "while_off" });
                Countly.userData.save();
                Countly.begin_session();
                expect(recorded()).to.deep.equal([]);
                expect(lines.filter((line) => line.indexOf("warning") === 0 && line.indexOf("racking is disabled") !== -1).length, "warnings").to.be.at.least(3);
                Countly.halt();
                answers = [{}];
                init();
            });
            cy.wait(200).then(() => {
                Countly.add_event({ key: "on_again" });
                expect(recorded()).to.include("on_again");
            });
        });
    });
});
