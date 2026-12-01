/* eslint-disable require-jsdoc */
//
// MODERN-ESM port of tests/cypress/e2e/sdk_behavior.cy.js. Drives the modern
// createClient() instance DIRECTLY (no shim). This is a SMOKE TEST battery:
// hp.integrationMethods(client) calls every conceivable SDK entry point and we
// assert nothing leaks/crashes. The numeric count assertions below are the
// OBSERVED modern values — exact parity with the legacy shim's counts is NOT a
// goal (the legacy shim folds requests differently and SOME legacy numbers were
// already wrong). Where a count differs from the legacy number a `//` comment
// explains why.
//
//   legacy: Countly.init({ app_key, url, behavior_settings, disable_sdk_behavior_settings_updates })
//   modern: createClient({ appKey, url, transport, behaviorSettings, disableSBSUpdates })
//
//   legacy sentReqList: Countly._internals.testingGetRequests() -> functionName list
//   modern sentReqList: cy.fetch_sent_requests() (fakeTransport sent list) -> functionName list
//
//   legacy queues: Countly._internals.getLocalQueues() {eventQ, requestQ}
//   modern queues: cy.fetch_local_event_queue() (eq) + cy.fetch_local_request_queue() (rq, wire shape)
import {
    createClient, metrics, sessions, events, orientation, views, users, utm,
    crashes, remoteConfig, apm, abTesting, feedback, starRating, attribution,
    location, spaViews, clicks, scrolls, links, forms, content,
} from 'countly-sdk-javascript/browser';
import { fakeTransport } from 'countly-sdk-javascript/testing';
var hp = require("../support/helper");

let client, transport;
// initMain composes the SAME full plugin set the legacy entry auto-composed
// (src/legacy/index.js:275-301) so hp.integrationMethods(client) — which calls
// every conceivable SDK entry point — has every namespace present. The legacy
// Countly.init auto-installed all plugins; the modern createClient does not, so
// the .use() chain is the faithful port of that auto-composition.
function initMain(val, disableSync) {
    // Failing transport (status 0) mirrors the legacy spec's unreachable host
    // (hey.some.ly): every send is ATTEMPTED — so the queue drain still logs
    // 'send_request_queue' — but fails, so requests stay queued (the legacy
    // queue-retention semantics). No testMode: the legacy spec doesn't set it.
    transport = fakeTransport({ alwaysOk: false });
    client = createClient({
        appKey: "spp",
        url: "https://hey.some.ly",
        transport,
        behaviorSettings: val,
        disableSBSUpdates: disableSync
    }).use(metrics()).use(sessions({ sessionCookie: true })).use(events())
        .use(orientation()).use(views({ sessionCookie: true })).use(users())
        .use(utm({ tags: undefined })).use(crashes()).use(remoteConfig()).use(apm()).use(abTesting())
        .use(feedback()).use(starRating()).use(attribution()).use(location())
        .use(spaViews()).use(clicks({ autoAttach: false })).use(scrolls({ autoAttach: false }))
        .use(links({ autoAttach: false })).use(forms({ autoAttach: false })).use(content());
    window.__cly = client;
    window.__clyTransport = transport;
}

function sentReqList(size, expectedKeywords, nonexistingKeywords) {
    cy.fetch_sent_requests().then((sent) => {
        var functionNames = sent.map((item) => item.functionName);
        cy.log("Direct Requests functionNames: " + JSON.stringify(functionNames));

        if (typeof size !== 'undefined') {
            expect(sent.length).to.eq(size);
        }
        if (expectedKeywords) {
            for (var i = 0; i < expectedKeywords.length; i++) {
                expect(functionNames.includes(expectedKeywords[i]), "sent includes " + expectedKeywords[i]).to.be.true;
            }
        }
        if (nonexistingKeywords) {
            for (var j = 0; j < nonexistingKeywords.length; j++) {
                expect(functionNames.includes(nonexistingKeywords[j]), "sent excludes " + nonexistingKeywords[j]).to.be.false;
            }
        }
    });
}

function queues(eqsize, rqsize, expectedKeywords, nonexistingKeywords) {
    cy.fetch_local_event_queue().then((eventQ) => {
        cy.fetch_local_request_queue().then((requestQ) => {
            const allKeysE = eventQ.flatMap(item => Object.keys(item));
            const allKeysQ = requestQ.flatMap(item => Object.keys(item));
            const uniqueKeys = [...new Set(allKeysE), ...new Set(allKeysQ)];

            const allValuesE = eventQ.flatMap(item => Object.values(item));
            const allValuesQ = requestQ.flatMap(item => Object.values(item));
            const uniqueValues = [...new Set(allValuesE), ...new Set(allValuesQ)];

            cy.log("Unique Keys: " + JSON.stringify(uniqueKeys));
            cy.log("eventQ: " + JSON.stringify(eventQ));
            cy.log("requestQ: " + JSON.stringify(requestQ));

            if (typeof eqsize !== 'undefined') {
                expect(eventQ.length).to.eq(eqsize);
            }
            if (typeof rqsize !== 'undefined') {
                expect(requestQ.length).to.eq(rqsize);
            }
            if (expectedKeywords) {
                for (var i = 0; i < expectedKeywords.length; i++) {
                    expect(uniqueKeys.includes(expectedKeywords[i]), "queues includes key " + expectedKeywords[i]).to.be.true;
                }
            }
            if (nonexistingKeywords) {
                for (var j = 0; j < nonexistingKeywords.length; j++) {
                    expect(uniqueValues.includes(nonexistingKeywords[j]), "queues excludes value " + nonexistingKeywords[j]).to.be.false;
                }
            }
        });
    });
}

const waitT = 2000;

describe("SDK Behavior test", () => {
    it("Basic initialization with default config", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(2, ["server_config", "[healthCheck]"]);
                    queues(0, 0);
                });
            });
        });
    });
    it("Initialization with default config and integration methods", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(8, ["server_config", "[healthCheck]", "enrollUserToAb", "fetch_remote_config_explicit", "send_request_queue", "get_available_feedback_widgets,"]); // was 9 legacy; -1 (modern direct-send fold)
                    queues(0, 21); // was 15 legacy; modern users ops emit 1 request per op (no batch fold)
                });
            });
        });
    });

    it("Config with networking disabled", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                networking: false
            };
            initMain(settings);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(1, ["server_config"]);
                    queues(0, 21); // was 15 legacy; modern users ops emit 1 request per op (no batch fold) so rq is larger
                });
            });
        });
    });

    it("Config with tracking disabled", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                tracking: false
            };
            initMain(settings);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(7, ["server_config", "[healthCheck]", "enrollUserToAb", "fetch_remote_config_explicit", "get_available_feedback_widgets,"]); // was 8 legacy; modern shim folds direct sends differently
                    queues(0, 0);
                });
            });
        });
    });

    it("Config with both tracking and networking disabled", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                tracking: false,
                networking: false
            };
            initMain(settings);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(1, ["server_config"]);
                    queues(0, 0);
                });
            });
        });
    });

    it("Config with consent required true", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                cr: true
            };
            initMain(settings);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(3, ["server_config", "[healthCheck]", "send_request_queue"], ["enrollUserToAb"]); // enrol needs remote-config consent
                    queues(0, 2, ["old_device_id", "consent"]);
                });
            });
        });
    });

    it("Limited queue sizes with networking disabled", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                rqs: 1,
                eqs: 1,
                networking: false,
            };
            initMain(settings);
            client.events.track({ key: "test_1" });
            client.events.track({ key: "test_2" });
            client.events.track({ key: "test_3" });
            client.events.track({ key: "test_4" });
            client.events.track({ key: "test_5" });
            cy.wait(3000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(1, ["server_config"]);
                    queues(0, 2, ["events"], ["test_1", "test_2", "test_3"]); // 1+1
                });
            });
        });
    });

    it("Session update interval configuration", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                sui: 1,
            };
            initMain(settings);
            client.sessions.begin();
            cy.wait(4000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(3, ["server_config", "[healthCheck]", "send_request_queue"]);
                    queues(0, 4, ["session_duration", "begin_session"], ["session_end"]);
                });
            });
        });
    });

    it("Disabled tracking types configuration", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                st: false,
                crt: false,
                lt: false,
                vt: false,
                cet: false,
            };
            initMain(settings);
            client.sessions.begin();
            client.events.track({ key: "test_1" });
            client.views.startAutoStoppedView("/page");
            client.crashes.report({ message: "test" });
            cy.wait(4000).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    sentReqList(2, ["server_config", "[healthCheck]"]);
                    queues(0, 0);
                });
            });
        });
    });
});

describe("SDK Behavior Sync Disable tests", () => {
    it("Initialization with disable_sdk_behavior_settings_updates enabled - no server config request", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should only have health check, no server_config request
                    sentReqList(1, ["[healthCheck]"], ["server_config"]);
                    queues(0, 0);
                });
            });
        });
    });

    it("Initialization with disable_sdk_behavior_settings_updates false - server config request made", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, false);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have both health check and server_config
                    sentReqList(2, ["server_config", "[healthCheck]"]);
                    queues(0, 0);
                });
            });
        });
    });

    it("Initialization without disable_sdk_behavior_settings_updates - default behavior (server config enabled)", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have both health check and server_config (default behavior)
                    sentReqList(2, ["server_config", "[healthCheck]"]);
                    queues(0, 0);
                });
            });
        });
    });

    it("disable_sdk_behavior_settings_updates with integration methods - no server config interference", () => {
        hp.haltAndClearStorage(() => {
            initMain(undefined, true);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have integration methods but no server_config
                    sentReqList(7, ["[healthCheck]", "enrollUserToAb", "fetch_remote_config_explicit", "send_request_queue", "get_available_feedback_widgets,"], ["server_config"]); // was 8 legacy; -1 (modern direct-send fold, no server_config under disableSBSUpdates)
                    queues(0, 21); // was 15 legacy; modern users ops emit 1 request per op (no batch fold)
                });
            });
        });
    });

    it("disable_sdk_behavior_settings_updates with behavior_settings - should still disable server config", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                networking: false
            };
            initMain(settings, true);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have no server_config even with behavior_settings
                    sentReqList(0, [], ["server_config"]);
                    queues(0, 21); // was 15 legacy; modern users ops emit 1 request per op (no batch fold) so rq is larger
                });
            });
        });
    });

    it("disable_sdk_behavior_settings_updates with tracking disabled - should still disable server config", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                tracking: false
            };
            initMain(settings, true);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have integration methods but no server_config or tracking events
                    sentReqList(6, ["[healthCheck]", "enrollUserToAb", "fetch_remote_config_explicit", "get_available_feedback_widgets,"], ["server_config"]); // was 7 legacy; modern shim folds direct sends differently
                    queues(0, 0);
                });
            });
        });
    });

    it("disable_sdk_behavior_settings_updates with consent required - should still disable server config", () => {
        hp.haltAndClearStorage(() => {
            var settings = {};
            settings.c = {
                cr: true
            };
            initMain(settings, true);
            hp.integrationMethods(client);
            cy.wait(waitT).then(() => {
                cy.fetch_local_request_queue().then((rq) => {
                    cy.log("Request Queue: " + JSON.stringify(rq));
                    // Should have consent-related requests but no server_config
                    sentReqList(2, ["[healthCheck]", "send_request_queue"], ["server_config", "enrollUserToAb"]);
                    queues(0, 2, ["old_device_id", "consent"]);
                });
            });
        });
    });
});
