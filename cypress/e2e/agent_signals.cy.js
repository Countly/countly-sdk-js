/* eslint-disable require-jsdoc */
var Countly = require("../../Countly.js");
var hp = require("../support/helper");

function initMain(extra) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        test_mode: true
    }, extra || {}));
}

/**
 * The parsed metrics of every queued request, in queue order, with the request
 * @returns {Cypress.Chainable<Array<{request: Object, metrics: Object}>>} one entry per queued request
 */
function queuedMetrics() {
    return cy.fetch_local_request_queue().then((rq) => (rq || []).map((r) => ({ request: r, metrics: JSON.parse(r.metrics) })));
}

/**
 * The queued request that carries an event
 * @param {Array<{request: Object, metrics: Object}>} queued - what queuedMetrics gave
 * @param {string} key - the event key
 * @returns {{request: Object, metrics: Object}} the request and its metrics
 */
function withEvent(queued, key) {
    var found = queued.find((q) => q.request.events && JSON.parse(q.request.events).some((e) => e.key === key));
    expect(found, "the request with event " + key).to.exist;
    return found;
}

/**
 * Records an event and moves it into the request queue
 * @param {string} key - the event key
 */
function recordEvent(key) {
    Countly.add_event({ key: key });
    Countly._internals.sendEventsForced();
}

/**
 * Gives the page a WebMCP context, as Chrome does on document.modelContext, that counts its toolactivated listeners
 * @returns {EventTarget} the context
 */
function installModelContext() {
    class RecordingContext extends EventTarget {
        constructor() {
            super();
            this.toolListeners = 0;
        }

        addEventListener(type, listener, options) {
            if (type === "toolactivated") {
                this.toolListeners++;
            }
            super.addEventListener(type, listener, options);
        }

        removeEventListener(type, listener, options) {
            if (type === "toolactivated") {
                this.toolListeners--;
            }
            super.removeEventListener(type, listener, options);
        }
    }
    var context = new RecordingContext();
    Object.defineProperty(document, "modelContext", { value: context, configurable: true });
    return context;
}

/**
 * A WebMCP tool activation, as the browser fires it when an agent calls one of the page's tools
 * @param {string} toolName - the tool's name
 * @returns {Event} the event
 */
function toolActivated(toolName) {
    var event = new Event("toolactivated");
    event.toolName = toolName;
    return event;
}

/**
 * A form submit, as an agent or a person makes it
 * @param {boolean} byAgent - whether an agent invoked it through WebMCP
 * @returns {Event} the event
 */
function submitEvent(byAgent) {
    var event = new Event("submit", { bubbles: true, cancelable: true });
    if (byAgent) {
        Object.defineProperty(event, "agentInvoked", { value: true });
    }
    return event;
}

describe("Agent signals", () => {
    afterEach(() => {
        delete document.modelContext;
        delete navigator.modelContext;
    });

    it("Reads automation evidence from the navigator and window it is given", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            var probe = Countly._internals.detectAutomationEvidence;
            var person = {
                webdriver: false,
                userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
                userAgentData: { brands: [{ brand: "Google Chrome" }, { brand: "Chromium" }] }
            };
            expect(probe(person, {}), "a person's browser").to.eql([]);
            expect(probe(Object.assign({}, person, { webdriver: true }), {}), "WebDriver").to.eql(["wd"]);
            expect(probe(Object.assign({}, person, { userAgent: "Mozilla/5.0 HeadlessChrome/141.0.0.0" }), {}), "a headless user agent").to.eql(["hl"]);
            expect(probe(Object.assign({}, person, { userAgentData: { brands: [{ brand: "HeadlessChrome" }] } }), {}), "headless brands").to.eql(["hl"]);
            ["__playwright__binding__", "__pwInitScripts", "callPhantom", "_phantom", "domAutomation", "domAutomationController", "__nightmare", "Cypress"].forEach((name) => {
                var win = {};
                win[name] = {};
                expect(probe(person, win), name).to.eql(["ag"]);
            });
            expect(probe({ webdriver: true, userAgent: "HeadlessChrome" }, { Cypress: {} }), "all of them").to.eql(["wd", "hl", "ag"]);
            // an element with id="Cypress" or name="_phantom" is readable on window, but from its prototype
            expect(probe(person, Object.create({ Cypress: {}, _phantom: {} })), "an element named like a tool").to.eql([]);
            expect(probe(null, {}), "no navigator").to.eql([]);
            expect(probe(person, null), "no window").to.eql([]);
            var throwing = {};
            Object.defineProperty(throwing, "webdriver", { get: () => {
                throw new Error("blocked");
            } });
            expect(probe(throwing, {}), "a navigator that throws").to.eql([]);
        });
    });

    it("Sends the evidence of this automated browser with every request", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.begin_session();
            recordEvent("agent_test");
            queuedMetrics().then((queued) => {
                expect(queued.filter((q) => q.request.begin_session), "the session's start").to.have.length(1);
                withEvent(queued, "agent_test");
                queued.forEach((q) => expect(q.metrics._agent).to.equal(hp.agentEvidence()));
            });
        });
    });

    it("Keeps the evidence and the values of recordMetrics while its request waits for the browser's details", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.recordMetrics({ _store: "call" });
            queuedMetrics().then((queued) => {
                expect(queued).to.have.length(1);
                expect(queued[0].metrics).to.include({ _store: "call", _agent: hp.agentEvidence() });
                expect(queued[0].metrics).to.include.keys("_resolution", "_locale", "_ua");
            });
        });
    });

    it("Sends no evidence with agent_signals off", () => {
        hp.haltAndClearStorage(() => {
            initMain({ agent_signals: false });
            Countly.begin_session();
            recordEvent("agent_test");
            queuedMetrics().then((queued) => {
                expect(queued.filter((q) => q.request.begin_session), "the session's start").to.have.length(1);
                withEvent(queued, "agent_test");
                queued.forEach((q) => expect(q.metrics).to.not.have.property("_agent"));
            });
        });
    });

    it("Follows the server's ags setting over the init option", () => {
        hp.haltAndClearStorage(() => {
            initMain({ behavior_settings: { c: { ags: false } } });
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.length).to.be.at.least(1);
                queued.forEach((q) => expect(q.metrics).to.not.have.property("_agent"));
            });
        });
    });

    it("Sends evidence when the server's ags turns on what the init option turned off", () => {
        hp.haltAndClearStorage(() => {
            initMain({ agent_signals: false, behavior_settings: { c: { ags: true } } });
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.length).to.be.at.least(1);
                queued.forEach((q) => expect(q.metrics._agent).to.equal(hp.agentEvidence()));
            });
        });
    });

    it("Sends the evidence only with the sessions consent", () => {
        hp.haltAndClearStorage(() => {
            initMain({ require_consent: true });
            Countly.add_consent(["events"]);
            recordEvent("before_sessions_consent");
            queuedMetrics().then((queued) => {
                expect(withEvent(queued, "before_sessions_consent").metrics).to.not.have.property("_agent");
                Countly.add_consent(["sessions"]);
                recordEvent("after_sessions_consent");
                queuedMetrics().then((later) => {
                    expect(withEvent(later, "after_sessions_consent").metrics._agent).to.equal(hp.agentEvidence());
                });
            });
        });
    });

    it("Adds wm once an agent uses the page's WebMCP tools", () => {
        hp.haltAndClearStorage(() => {
            var context = installModelContext();
            initMain();
            expect(context.toolListeners, "listens on document.modelContext").to.equal(1);
            Countly.begin_session();
            context.dispatchEvent(toolActivated("book_table"));
            context.dispatchEvent(toolActivated("book_table"));
            recordEvent("after_tool");
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent, "before the tool was used").to.equal(hp.agentEvidence());
                expect(withEvent(queued, "after_tool").metrics._agent, "after, once").to.equal(hp.agentEvidence() + ",wm");
            });
        });
    });

    it("Adds wm when an agent submits a form through WebMCP, not when a person does", () => {
        hp.haltAndClearStorage(() => {
            installModelContext();
            initMain();
            var form = document.createElement("form");
            // Firefox submits a form for a dispatched submit event, which would reload the spec's page
            form.addEventListener("submit", (event) => event.preventDefault());
            document.body.appendChild(form);
            form.dispatchEvent(submitEvent(false));
            Countly.begin_session();
            form.dispatchEvent(submitEvent(true));
            recordEvent("after_submit");
            form.remove();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent, "after a person's submit").to.equal(hp.agentEvidence());
                expect(withEvent(queued, "after_submit").metrics._agent, "after an agent's submit").to.equal(hp.agentEvidence() + ",wm");
            });
        });
    });

    it("Listens on window where the browser has navigator.modelContext only", () => {
        hp.haltAndClearStorage(() => {
            Object.defineProperty(navigator, "modelContext", { value: {}, configurable: true });
            initMain();
            window.dispatchEvent(toolActivated("book_table"));
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence() + ",wm");
            });
        });
    });

    ["document", "navigator"].forEach((owner) => {
        it("Starts on a page where " + owner + ".modelContext cannot be read", () => {
            hp.haltAndClearStorage(() => {
                Object.defineProperty(owner === "document" ? document : navigator, "modelContext", {
                    configurable: true,
                    get: () => {
                        throw new Error("blocked");
                    }
                });
                initMain();
                recordEvent("on_a_blocked_page");
                queuedMetrics().then((queued) => {
                    expect(withEvent(queued, "on_a_blocked_page").metrics._agent).to.equal(hp.agentEvidence());
                });
            });
        });
    });

    it("Listens for nothing on a page without WebMCP", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            window.dispatchEvent(toolActivated("book_table"));
            document.dispatchEvent(submitEvent(true));
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence());
            });
        });
    });

    it("Stops listening for WebMCP when halted", () => {
        hp.haltAndClearStorage(() => {
            var context = installModelContext();
            initMain();
            expect(context.toolListeners).to.equal(1);
            Countly.halt();
            expect(context.toolListeners).to.equal(0);
        });
    });

    it("Sends the site's label after the evidence, and clears it with null", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.set_agent("chatgpt-agent");
            Countly.begin_session();
            Countly.set_agent(null);
            recordEvent("after_clear");
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence() + ",d:chatgpt-agent");
                expect(withEvent(queued, "after_clear").metrics._agent).to.equal(hp.agentEvidence());
            });
        });
    });

    it("Ignores labels that are not strings, and cuts long ones to the value limit", () => {
        hp.haltAndClearStorage(() => {
            initMain({ max_value_size: 10 });
            Countly.set_agent("  bot-manager-label  ");
            Countly.set_agent(42);
            Countly.set_agent(undefined);
            Countly.set_agent({ name: "x" });
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence() + ",d:bot-manage");
            });
        });
    });

    it("Clears the label with an empty one, or one of only commas, spaces and control characters", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.set_agent("first");
            Countly.set_agent("");
            Countly.begin_session();
            Countly.set_agent("second");
            Countly.set_agent(" ,\n, ");
            recordEvent("after_blank");
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent, "after an empty label").to.equal(hp.agentEvidence());
                expect(withEvent(queued, "after_blank").metrics._agent, "after a blank one").to.equal(hp.agentEvidence());
            });
        });
    });

    it("Keeps commas and control characters out of the label, and never throws on a bad one", () => {
        hp.haltAndClearStorage(() => {
            initMain();
            Countly.set_agent("crawler,hl\n x");
            expect(() => Countly.set_agent(Symbol("bot")), "a symbol").to.not.throw();
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence() + ",d:crawler hl x");
            });
        });
    });

    it("Sees an agent's WebMCP submit also when the page stops the event", () => {
        hp.haltAndClearStorage(() => {
            installModelContext();
            initMain();
            var form = document.createElement("form");
            form.addEventListener("submit", (event) => {
                event.preventDefault();
                event.stopPropagation();
            });
            document.body.appendChild(form);
            Countly.begin_session();
            form.dispatchEvent(submitEvent(true));
            recordEvent("after_submit");
            form.remove();
            queuedMetrics().then((queued) => {
                expect(withEvent(queued, "after_submit").metrics._agent).to.equal(hp.agentEvidence() + ",wm");
            });
        });
    });

    it("Sends no health check, remote config, A/B, feedback or content request from an ignored agent visit", () => {
        var sent = [];
        var answers = [];
        hp.haltAndClearStorage(() => {
            Countly.init({
                app_key: hp.appKey,
                url: "https://your.domain.count.ly",
                manual_session_control: false,
                ignore_agents: true,
                remote_config: true,
                fake_request_handler: (req) => {
                    if (req.params.method !== "sc") {
                        sent.push(req.url + " " + (req.params.method || (req.params.hc ? "hc" : "")));
                    }
                    return { status: 200, responseText: "{\"result\":\"Success\"}" };
                }
            });
            Countly.fetch_remote_config();
            Countly.enrollUserToAb(["key"]);
            Countly.remoteConfig.testingDownloadVariantInformation((result, error) => answers.push([result, error]));
            Countly.get_available_feedback_widgets((list, error) => answers.push([list, error.message]));
            Countly.presentRatingWidgetWithID("widget");
            Countly.initializeRatingWidgets(["widget"]);
            Countly.content.enterContentZone();
            cy.wait(1500).then(() => {
                expect(sent).to.eql([]);
                expect(answers).to.eql([["Error", "Visits with agent evidence are ignored"], [null, "Visits with agent evidence are ignored"]]);
            });
        });
    });

    it("Puts the label on the automatic session, which init begins before set_agent can run", () => {
        hp.haltAndClearStorage(() => {
            initMain({ manual_session_control: false });
            Countly.set_agent("chatgpt-agent");
            Countly.set_agent(null);
            recordEvent("after_clear");
            queuedMetrics().then((queued) => {
                var starts = queued.filter((q) => q.request.begin_session);
                expect(starts).to.have.length(1);
                expect(starts[0].metrics._agent).to.equal(hp.agentEvidence() + ",d:chatgpt-agent");
                expect(starts[0].metrics, "the metrics of a session start").to.include.keys("_resolution", "_locale", "_ua");
                expect(withEvent(queued, "after_clear").metrics._agent).to.equal(hp.agentEvidence());
            });
        });
    });

    it("Leaves the label off the automatic session with agent_signals off", () => {
        hp.haltAndClearStorage(() => {
            initMain({ manual_session_control: false, agent_signals: false });
            Countly.set_agent("chatgpt-agent");
            queuedMetrics().then((queued) => {
                var starts = queued.filter((q) => q.request.begin_session);
                expect(starts).to.have.length(1);
                expect(starts[0].metrics).to.not.have.property("_agent");
            });
        });
    });

    it("Applies a label queued before init", () => {
        hp.haltAndClearStorage(() => {
            Countly.q.push(["set_agent", "queued-agent"]);
            initMain();
            Countly._internals.processAsyncQueue();
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.find((q) => q.request.begin_session).metrics._agent).to.equal(hp.agentEvidence() + ",d:queued-agent");
            });
        });
    });

    it("Sends nothing from this automated browser with ignore_agents on", () => {
        hp.haltAndClearStorage(() => {
            initMain({ ignore_agents: true });
            Countly.begin_session();
            recordEvent("blocked");
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });

    it("Ignores agent visits also when it sends no evidence", () => {
        hp.haltAndClearStorage(() => {
            initMain({ ignore_agents: true, agent_signals: false });
            Countly.begin_session();
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });

    it("Ignores agent visits when the server's iga says so", () => {
        hp.haltAndClearStorage(() => {
            initMain({ behavior_settings: { c: { iga: true } } });
            Countly.begin_session();
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq.length).to.equal(0);
            });
        });
    });

    it("Keeps agent visits when the server's iga turns off the init option", () => {
        hp.haltAndClearStorage(() => {
            initMain({ ignore_agents: true, behavior_settings: { c: { iga: false } } });
            Countly.begin_session();
            queuedMetrics().then((queued) => {
                expect(queued.filter((q) => q.request.begin_session)).to.have.length(1);
            });
        });
    });
});

describe("Agent signals, with the server's answers", () => {
    /**
     * Inits the SDK against a server whose answers to the behavior settings requests are given, and keeps what it gets
     * @param {Object} settings - the behavior settings of the answer
     * @param {Object=} options - more init options
     * @returns {Array<Object>} the parameters of every other request, filled as they are sent
     */
    function initAnswered(settings, options) {
        var sent = [];
        Countly.init(Object.assign({
            manual_session_control: true,
            app_key: hp.appKey,
            url: "https://your.domain.count.ly",
            interval: 200,
            fake_request_handler: (req) => {
                if (req.params.method === "sc") {
                    return { status: 200, responseText: JSON.stringify({ v: 1, t: 1, c: settings }) };
                }
                sent.push(JSON.parse(JSON.stringify(req.params)));
                return { status: 200, responseText: "{\"result\":\"Success\"}" };
            }
        }, options || {}));
        return sent;
    }

    [["ags", { agent_signals: false }, { c: { ags: true } }], ["ags", {}, { c: { ags: false } }]].forEach(([key, options, stored]) => {
        it("Goes back to the site's own " + key + " (" + (options.agent_signals !== false) + ") once the server takes the setting out", () => {
            hp.haltAndClearStorage(() => {
                initAnswered({}, Object.assign({ behavior_settings: stored, test_mode: true }, options));
                recordEvent("setting_taken_back");
                queuedMetrics().then((queued) => {
                    var agent = withEvent(queued, "setting_taken_back").metrics._agent;
                    expect(agent).to.equal(options.agent_signals === false ? undefined : hp.agentEvidence());
                });
            });
        });
    });

    it("Ignores an iga that is not true or false", () => {
        hp.haltAndClearStorage(() => {
            var sent = initAnswered({ iga: "yes" }, { behavior_settings: { c: { iga: "yes" } } });
            Countly.begin_session();
            cy.wait(1500).then(() => {
                expect(sent.filter((params) => params.begin_session)).to.have.length(1);
            });
        });
    });

    it("Begins no session when one answer turns on the automatic sessions and iga", () => {
        hp.haltAndClearStorage(() => {
            var sent = initAnswered({ ast: true, iga: true }, { behavior_settings: { c: { ast: false } } });
            cy.wait(1500).then(() => {
                expect(sent.filter((params) => params.begin_session)).to.eql([]);
            });
        });
    });

    it("Sends only the device ID merge of an ignored agent visit, without what the page shows about the agent", () => {
        hp.haltAndClearStorage(() => {
            var sent = initAnswered({}, { device_id: "before_login", ignore_agents: true });
            Countly.change_id("user1", true);
            recordEvent("after_login");
            cy.wait(1500).then(() => {
                expect(sent.map((params) => [params.old_device_id, params.device_id, params.events])).to.eql([["before_login", "user1", undefined]]);
                expect(Object.keys(JSON.parse(sent[0].metrics))).to.eql(["_ua"]);
            });
        });
    });

    it("Sends no event when one answer requires the consent and turns iga on in the temporary consent mode", () => {
        cy.intercept("https://your.domain.count.ly/o/sdk*", { delay: 2000, statusCode: 200, body: { v: 1, t: 1, c: { cr: true, iga: true } } }).as("settings");
        hp.haltAndClearStorage(() => {
            // past the first heartbeats, and with a long interval, the event still waits in the event queue when the answer comes
            initMain({ enable_temp_consent_mode: true, interval: 60000 });
            cy.wait(1200).then(() => {
                Countly.add_event({ key: "before_answer" });
            });
            cy.wait("@settings");
            cy.wait(300);
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq).to.eql([]);
                expect(Countly._internals.getLocalQueues().eventQ).to.eql([]);
            });
        });
    });

    it("Leaves the label off a session start that is sent before the visitor decides", () => {
        cy.intercept("https://your.domain.count.ly/o/sdk*", { delay: 1000, statusCode: 200, body: { v: 1, t: 1, c: { cr: true } } }).as("settings");
        hp.haltAndClearStorage(() => {
            initMain({ enable_temp_consent_mode: true, manual_session_control: false });
            cy.wait("@settings");
            cy.wait(500).then(() => {
                Countly.set_agent("chatgpt-agent");
            });
            queuedMetrics().then((queued) => {
                var starts = queued.filter((q) => q.request.begin_session);
                expect(starts).to.have.length(1);
                expect(starts[0].metrics._agent).to.equal(hp.agentEvidence());
            });
        });
    });

    it("Drops what the page has not sent yet when the server's answer turns iga on", () => {
        cy.intercept("https://your.domain.count.ly/o/sdk*", { delay: 1000, statusCode: 200, body: { v: 1, t: 1, c: { iga: true } } }).as("settings");
        hp.haltAndClearStorage(() => {
            var waiting = () => Countly._internals.getLocalQueues().requestQ;
            initMain();
            recordEvent("before_answer");
            cy.wait(500).then(() => {
                expect(waiting(), "requests before the answer").to.have.length(1);
            });
            cy.wait("@settings");
            cy.fetch_local_request_queue().then((rq) => {
                expect(rq).to.eql([]);
                expect(waiting()).to.eql([]);
            });
        });
    });
});

describe("Agent signals, before the visitor decides about the consent", () => {
    var sent = [];

    /**
     * Inits the SDK in the temporary consent mode, with an automatic session, and keeps what it sends in "sent"
     * @param {Object=} options - more init options
     */
    function initUndecided(options) {
        sent = [];
        Countly.init(Object.assign({
            app_key: hp.appKey,
            url: "https://your.domain.count.ly",
            manual_session_control: false,
            interval: 200,
            require_consent: true,
            enable_temp_consent_mode: true,
            fake_request_handler: (req) => {
                sent.push(JSON.parse(JSON.stringify(req.params)));
                return { status: 200, responseText: req.params.method === "sc" ? "{\"v\":1,\"t\":1,\"c\":{}}" : "{\"result\":\"Success\"}" };
            }
        }, options || {}));
    }

    it("Sends the evidence and the label of the waiting session start once the visitor accepts", () => {
        hp.haltAndClearStorage(() => {
            initUndecided();
            Countly.set_agent("chatgpt-agent");
            cy.wait(1500).then(() => {
                expect(sent, "sent before the decision").to.eql([]);
                Countly.add_all_consents();
            });
            cy.wait(2500).then(() => {
                var starts = sent.filter((params) => params.begin_session);
                expect(starts).to.have.length(1);
                expect(JSON.parse(starts[0].metrics)._agent).to.equal(hp.agentEvidence() + ",d:chatgpt-agent");
                expect(JSON.parse(starts[0].metrics)).to.include.keys("_resolution", "_ua");
            });
        });
    });

    it("Sends no evidence when the visitor refuses", () => {
        hp.haltAndClearStorage(() => {
            initUndecided();
            Countly.set_agent("chatgpt-agent");
            Countly.remove_all_consents();
            cy.wait(2500).then(() => {
                expect(sent.filter((params) => params.consent), "the state of the consent").to.have.length(1);
                expect(sent.filter((params) => (params.metrics || "").indexOf("_agent") !== -1)).to.eql([]);
            });
        });
    });

    it("Sends the events of an earlier page without what this page shows", () => {
        hp.haltAndClearStorage(() => {
            sessionStorage.setItem(hp.appKey + "/cly_event", JSON.stringify([{ key: "event_of_earlier_page", count: 1, timestamp: Date.now(), hour: 1, dow: 1 }]));
            initUndecided();
            cy.wait(1500).then(() => {
                var earlier = sent.filter((params) => params.events);
                expect(earlier).to.have.length(1);
                expect(Object.keys(JSON.parse(earlier[0].metrics))).to.eql(["_ua"]);
            });
        });
    });

    it("Drops what waits for the decision once the site labels the visit an ignored agent's", () => {
        cy.visit("./cypress/fixtures/agent_behavior.html?temp=1&iga=1");
        cy.wait(500);
        cy.window().then((win) => {
            var waiting = () => win.Countly._internals.getLocalQueues().requestQ;
            expect(waiting().filter((request) => request.begin_session), "sessions that wait").to.have.length(1);
            win.Countly.set_agent("bot-manager");
            expect(waiting()).to.eql([]);
            win.Countly.add_all_consents();
        });
        cy.wait(2500);
        cy.window().then((win) => expect(win.sentRequests).to.eql([]));
    });
});

describe("Agent signals, on a page that the browser prepares in advance", () => {
    afterEach(() => {
        delete document.prerendering;
    });

    it("Sends the evidence and the label once the visitor opens the page", () => {
        hp.haltAndClearStorage(() => {
            var prerendering = true;
            var context = installModelContext();
            Object.defineProperty(document, "prerendering", { configurable: true, get: () => prerendering });
            initMain({ manual_session_control: false });
            Countly.set_agent("chatgpt-agent");
            expect(context.toolListeners, "listeners before the page is opened").to.equal(0);
            prerendering = false;
            document.dispatchEvent(new Event("prerenderingchange"));
            expect(context.toolListeners, "listeners once it is opened").to.equal(1);
            delete document.modelContext;
            queuedMetrics().then((queued) => {
                var starts = queued.filter((q) => q.request.begin_session);
                expect(starts).to.have.length(1);
                expect(starts[0].metrics._agent).to.equal(hp.agentEvidence() + ",d:chatgpt-agent");
            });
        });
    });
});

// the page hides the test browser's own evidence, as an agent that drives a normal browser shows none
describe("Agent signals, a label on a page without evidence", () => {
    const fixture = "./cypress/fixtures/agent_behavior.html";

    [["early", "before init"], ["late", "right after init"]].forEach(([param, when]) => {
        it("Reaches the start of the automatic session when given " + when, () => {
            cy.visit(fixture + "?" + param + "=bot-manager");
            cy.window().its("sentRequests").should((sent) => {
                var starts = sent.filter((params) => params.begin_session);
                expect(starts).to.have.length(1);
                expect(JSON.parse(starts[0].metrics)._agent).to.equal("d:bot-manager");
            });
        });

        it("Keeps the page from sending anything with ignore_agents on when given " + when, () => {
            cy.visit(fixture + "?iga=1&" + param + "=bot-manager");
            cy.wait(1500);
            cy.window().then((win) => expect(win.sentRequests).to.eql([]));
        });
    });

    it("Loses no request once the label is cleared, also when a dropped one is on its way", () => {
        var arrived = [];
        cy.intercept("https://your.domain.count.ly/**", (req) => {
            var events = JSON.parse(new URLSearchParams(typeof req.body === "string" ? req.body : "").get("events") || "[]");
            var own = events.map((e) => e.key).filter((key) => key.indexOf("[CLY]_") !== 0);
            arrived.push(...own);
            req.reply({ delay: own.length ? 1500 : 0, statusCode: 200, body: { result: "Success" } });
        });
        // with storage "none" the sent request is taken off the front of the queue
        cy.visit(fixture + "?iga=1&net=1&storage=none");
        cy.wait(1200);
        cy.window().then((win) => win.Countly.add_event({ key: "first" }));
        cy.wrap(arrived, { timeout: 5000 }).should("eql", ["first"]);
        cy.window().then((win) => {
            win.Countly.set_agent("bot-manager");
            win.Countly.set_agent(null);
            win.Countly.add_event({ key: "second" });
        });
        cy.wrap(arrived, { timeout: 8000 }).should("eql", ["first", "second"]);
    });

    it("Drops also what the page left in the shared storage after a failed request", () => {
        var arrived = [];
        cy.intercept("https://your.domain.count.ly/**", (req) => {
            var events = JSON.parse(new URLSearchParams(typeof req.body === "string" ? req.body : "").get("events") || "[]");
            var own = events.map((e) => e.key).filter((key) => key.indexOf("[CLY]_") !== 0);
            arrived.push(...own);
            req.reply(own.length ? { statusCode: 500, body: {} } : { statusCode: 200, body: { result: "Success" } });
        });
        var shared = (win) => JSON.parse(win.localStorage.getItem("AGENT_BEHAVIOR_APP_KEY/cly_queue") || "[]");
        cy.visit(fixture + "?iga=1&net=1");
        cy.wait(1200);
        cy.window().then((win) => win.Countly.add_event({ key: "first" }));
        cy.window().should((win) => {
            expect(arrived).to.eql(["first"]);
            expect(shared(win), "left in the shared storage").to.have.length(1);
        });
        cy.window().then((win) => {
            win.localStorage.setItem("AGENT_BEHAVIOR_APP_KEY/cly_queue", JSON.stringify(shared(win).concat({ events: "[]", timestamp: 1, device_id: "other_page" })));
            win.Countly.set_agent("bot-manager");
            expect(shared(win).map((request) => request.device_id), "what an earlier page left stays").to.eql(["other_page"]);
        });
    });

    it("Keeps the device ID merge that waits when the label is given right after it, with ignore_agents on", () => {
        cy.visit(fixture + "?iga=1");
        cy.wait(1000);
        cy.window().then((win) => {
            win.sentRequests.length = 0;
            win.Countly.change_id("user1", true);
            win.Countly.add_event({ key: "after_login" });
            win.Countly.set_agent("bot-manager");
        });
        cy.wait(1500);
        cy.window().then((win) => {
            expect(win.sentRequests.map((params) => [params.device_id, !!params.old_device_id])).to.eql([["user1", true]]);
        });
    });

    it("Sends the one health check of a visitor who opts out around init and in again, with ignore_agents on", () => {
        cy.visit(fixture + "?iga=1&optout=1");
        cy.wait(1000);
        cy.window().then((win) => {
            expect(win.sentRequests.filter((params) => params.hc), "while opted out").to.eql([]);
            // opting in reads the page's evidence again
            delete win.Cypress;
            win.Countly.opt_in();
        });
        cy.wait(1000);
        cy.window().then((win) => {
            expect(win.sentRequests.filter((params) => params.hc)).to.have.length(1);
            win.Countly.opt_out();
            win.Countly.opt_in();
        });
        cy.wait(500);
        cy.window().then((win) => expect(win.sentRequests.filter((params) => params.hc)).to.have.length(1));
    });

    it("Leaves a visit without a label its session start and its one health check with ignore_agents on", () => {
        cy.visit(fixture + "?iga=1");
        cy.wait(1500);
        cy.window().then((win) => {
            expect(win.sentRequests.filter((params) => params.begin_session)).to.have.length(1);
            expect(win.sentRequests.filter((params) => params.hc)).to.have.length(1);
        });
    });
});
