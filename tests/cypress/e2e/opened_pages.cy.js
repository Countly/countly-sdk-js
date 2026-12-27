/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

var sent = [];

function options(extra) {
    return Object.assign({
        app_key: hp.appKey,
        url: "https://your.domain.count.ly",
        enable_orientation_tracking: false,
        fake_request_handler: (req) => {
            sent.push({ functionName: req.functionName, params: JSON.parse(JSON.stringify(req.params)) });
        }
    }, extra || {});
}

function sentViews() {
    return sent.filter((req) => req.params.events).flatMap((req) => JSON.parse(req.params.events)).filter((e) => e.key === "[CLY]_view");
}

function viewStarts() {
    return sentViews().filter((e) => e.segmentation.visit === 1).map((e) => e.segmentation.name);
}

describe("A page that the browser prepares in advance", () => {
    var prerendering;

    function prepare(run) {
        hp.haltAndClearStorage(() => {
            sent = [];
            prerendering = true;
            Object.defineProperty(document, "prerendering", { configurable: true, get: () => prerendering });
            run();
        });
    }
    function open() {
        prerendering = false;
        document.dispatchEvent(new Event("prerenderingchange"));
    }
    afterEach(() => {
        prerendering = false;
        delete document.prerendering;
    });

    it("starts nothing and sends nothing until the visitor opens it, and then as a normal page", () => {
        prepare(() => {
            var instance = Countly.init(options());
            Countly.track_sessions();
            Countly.track_pageview("page");
            instance.add_event({ key: "from_instance" });
            var preparedAt = Date.now();
            cy.wait(1500).then(() => {
                expect(sent, "requests before the page is opened").to.deep.equal([]);
                expect(localStorage.getItem(hp.appKey + "/cly_id"), "stored before it is opened").to.equal(null);
                expect(localStorage.getItem(hp.appKey + "/cly_session"), "session before it is opened").to.equal(null);
                open();
                expect(Countly.i[hp.appKey], "the instance the page got").to.equal(instance);
            });
            cy.wait(2500).then(() => {
                expect(sent.filter((req) => req.params.begin_session).length, "sessions").to.equal(1);
                expect(viewStarts()).to.deep.equal(["page"]);
                expect(sentViews()[0].timestamp, "the time of the view").to.be.greaterThan(preparedAt + 1400);
                instance.add_event({ key: "after_the_start" });
                var keys = sent.filter((req) => req.params.events).flatMap((req) => JSON.parse(req.params.events)).concat(Countly._internals.getLocalQueues().eventQ).map((e) => e.key);
                expect(keys).to.include.members(["from_instance", "after_the_start"]);
                expect(instance.get_device_id()).to.equal(Countly.get_device_id());
            });
        });
    });

    it("has everything that a page reads or calls right after init", () => {
        prepare(() => {
            // as page plugins, for example the one for performance monitoring, add their functions
            Countly.CountlyClass.prototype.page_plugin = function() {
                return this.app_key;
            };
            var kept = null;
            Countly.init(options());
            Countly.init(options({ app_key: "second" }));
            expect(Countly.device_id, "the ID that pages put into links").to.equal(Countly.get_device_id());
            expect(Countly.app_key).to.equal(hp.appKey);
            expect(Countly.page_plugin(), "a page plugin").to.equal(hp.appKey);
            expect(Countly.i.second.page_plugin()).to.equal("second");
            expect(Countly.check_consent("events"), "consent while none is required").to.equal(true);
            expect(Countly.check_any_consent()).to.equal(true);
            expect(Countly.userData.set, "user properties").to.be.a("function");
            kept = Countly.add_event;
            Countly.i.second.add_event({ key: "for_second" });
            open();
            kept({ key: "with_a_kept_function" });
            expect(Countly._internals.getLocalQueues().eventQ.map((e) => e.key)).to.deep.equal(["with_a_kept_function"]);
            expect(Countly.i.second._internals.getLocalQueues().eventQ.map((e) => e.key)).to.deep.equal(["for_second"]);
            delete Countly.CountlyClass.prototype.page_plugin;
            Countly.i.second.halt();
        });
    });

    [
        ["the ID in its address", { getSearchQuery: () => "?a=b&cly_device_id=from%20link" }, "from link", "URL_PROVIDED"],
        ["the temporary ID of offline mode", { offline_mode: true }, "[CLY]_temp_id", "TEMPORARY_ID"],
        ["one ID without a storage", { storage: "none" }, null, "SDK_GENERATED"],
        ["a new ID with clear_stored_id", { clear_stored_id: true }, null, "SDK_GENERATED"]
    ].forEach(([what, extra, id, type]) => {
        it("has " + what + ", as once it is opened", () => {
            prepare(() => {
                var getSearchQuery = Countly.getSearchQuery;
                Countly.init(options(extra));
                var before = [Countly.get_device_id(), Countly.get_device_id(), Countly.device_id];
                open();
                expect(before).to.deep.equal([Countly.get_device_id(), Countly.get_device_id(), Countly.get_device_id()]);
                if (id) {
                    expect(before[0]).to.equal(id);
                }
                var types = Countly.DeviceIdType;
                expect(Countly.get_device_id_type()).to.equal(type in types ? types[type] : types.DEVELOPER_SUPPLIED);
                // the Countly object keeps the options of the first instance
                Countly.getSearchQuery = getSearchQuery;
            });
        });
    });

    it("begins the session of a site whose sessions start with init", () => {
        prepare(() => {
            Countly.init(options({ behavior_settings: { v: 1, t: 1, c: { ast: true } } }));
            Countly.get_device_id();
            open();
            cy.wait(1500).then(() => {
                expect(sent.filter((req) => req.params.begin_session).length, "sessions").to.equal(1);
            });
        });
    });

    it("starts as usual when the options are on the Countly object, as in the asynchronous snippet", () => {
        prepare(() => {
            var given = options();
            var had = {};
            Object.keys(given).forEach((key) => {
                had[key] = Countly[key];
                Countly[key] = given[key];
            });
            delete Countly.device_id;
            delete Countly.ignore_visitor;
            Countly.init();
            var id = Countly.device_id;
            expect(id).to.have.length(36);
            open();
            expect(Countly.get_device_id()).to.equal(id);
            expect(Countly.get_device_id_type(), "an ID of the SDK, not of the site").to.equal(Countly.DeviceIdType.SDK_GENERATED);
            expect(Countly.ignore_visitor, "ignored").to.equal(false);
            Object.keys(had).forEach((key) => {
                Countly[key] = had[key];
            });
        });
    });

    it("has the device ID at once, the same that it uses once it is opened", () => {
        prepare(() => {
            Countly.init(options());
            var id = Countly.get_device_id();
            expect(id).to.have.length(36);
            expect(Countly.get_device_id_type()).to.equal(Countly.DeviceIdType.SDK_GENERATED);
            open();
            expect(Countly.get_device_id()).to.equal(id);
            expect(Countly.get_device_id_type()).to.equal(Countly.DeviceIdType.SDK_GENERATED);
        });
    });

    it("uses the stored ID, or the one the site gives, and the stored remote config", () => {
        prepare(() => {
            Countly.init(options({ device_id: "given" }));
            expect(Countly.get_device_id()).to.equal("given");
            expect(Countly.get_device_id_type()).to.equal(Countly.DeviceIdType.DEVELOPER_SUPPLIED);
            Countly.halt();
            localStorage.setItem(hp.appKey + "/cly_id", "stored");
            localStorage.setItem(hp.appKey + "/cly_remote_configs", JSON.stringify({ color: "red" }));
            Countly.init(options({ device_id: "given" }));
            expect(Countly.get_device_id()).to.equal("stored");
            expect(Countly.get_remote_config("color")).to.equal("red");
            expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
            open();
            expect(Countly.get_device_id()).to.equal("stored");
        });
    });

    it("sends the calls of each app to that app", () => {
        prepare(() => {
            Countly.init(options());
            var second = Countly.init(options({ app_key: "second" }));
            second.add_event({ key: "for_second" });
            Countly.add_event({ key: "for_first" });
            open();
            cy.wait(4000).then(() => {
                var apps = {};
                sent.filter((req) => req.params.events).forEach((req) => JSON.parse(req.params.events).forEach((e) => {
                    apps[e.key] = req.params.app_key;
                }));
                Countly.i.second.halt();
                expect(apps).to.include({ for_first: hp.appKey, for_second: "second" });
            });
        });
    });

    it("does not start any more once the site halts it", () => {
        prepare(() => {
            Countly.init(options());
            Countly.add_event({ key: "dropped" });
            Countly.halt();
            open();
            expect(Countly.i).to.equal(undefined);
            expect(sent).to.deep.equal([]);
            expect(Countly.q, "waiting calls").to.deep.equal([]);
        });
    });

    it("starts at once with ignore_prefetch turned off", () => {
        prepare(() => {
            Countly.init(options({ ignore_prefetch: false }));
            expect(Countly.i[hp.appKey]).to.be.an("object");
            expect(sent.map((req) => req.functionName)).to.include("server_config");
        });
    });
});

describe("A page that comes back with the back or forward button", () => {
    beforeEach(() => {
        cy.stub(document, "hasFocus").returns(true);
    });

    function leaveAndComeBack(withBeforeUnload) {
        if (withBeforeUnload) {
            window.dispatchEvent(new Event("beforeunload"));
        }
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }

    [true, false].forEach((withBeforeUnload) => {
        it("starts its automatic view again and continues the session, " + (withBeforeUnload ? "as on a computer" : "as on a phone, which gives no beforeunload"), () => {
            hp.haltAndClearStorage(() => {
                sent = [];
                Countly.init(options({ enable_automatic_view_tracking: true, getViewName: () => "page" }));
                Countly.track_sessions();
                cy.wait(2500).then(() => leaveAndComeBack(withBeforeUnload));
                cy.wait(2500).then(() => {
                    expect(viewStarts()).to.deep.equal(["page", "page"]);
                    var ended = sentViews().filter((e) => typeof e.dur === "number");
                    expect(ended.length, "ended views").to.equal(1);
                    expect(ended[0].dur).to.be.within(2, 4);
                    expect(sent.filter((req) => req.params.begin_session).length, "sessions").to.equal(1);
                    window.dispatchEvent(new Event("beforeunload"));
                });
                cy.wait(1500).then(() => {
                    var seconds = sent.filter((req) => req.params.session_duration).reduce((sum, req) => sum + Number(req.params.session_duration), 0);
                    expect(seconds, "session time before and after").to.be.within(4, 7);
                });
            });
        });
    });

    it("begins a new session when the earlier one has expired", () => {
        hp.haltAndClearStorage(() => {
            sent = [];
            Countly.init(options());
            Countly.track_sessions();
            cy.wait(1500).then(() => {
                window.dispatchEvent(new Event("beforeunload"));
                window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
                localStorage.setItem(hp.appKey + "/cly_session", "1");
                window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
            });
            cy.wait(2000).then(() => {
                expect(sent.filter((req) => req.params.begin_session).length, "sessions").to.equal(2);
            });
        });
    });

    it("records no view of its own when the site records its views itself", () => {
        hp.haltAndClearStorage(() => {
            sent = [];
            Countly.init(options());
            Countly.track_pageview("page");
            cy.wait(1500).then(() => leaveAndComeBack(true));
            cy.wait(1500).then(() => expect(viewStarts()).to.deep.equal(["page"]));
        });
    });
});

describe("The segmentation keys that the SDK sets for a view", () => {
    it("can not be set by the site", () => {
        hp.haltAndClearStorage(() => {
            var warnings = [];
            Countly.init(options({ manual_session_control: true, test_mode: true, test_mode_eq: true, log_listener: (message, level) => level === "warning" && warnings.push(message) }));
            var given = { name: "other", visit: 5, start: 1, segment: "x", bounce: 1, exit: 1, view: "/x", domain: "x", dur: 9, color: "red" };
            Countly.track_pageview("page", null, given);
            var segmentation = Countly._internals.getLocalQueues().eventQ[0].segmentation;
            expect(segmentation).to.include({ name: "page", visit: 1, color: "red", view: window.location.pathname, domain: window.location.hostname });
            expect(segmentation).to.not.have.any.keys("start", "segment", "bounce", "exit", "dur");
            expect(warnings.filter((line) => line.indexOf("name, visit, start, segment, bounce, exit, view, domain, dur") !== -1).length).to.equal(1);
            expect(given.bounce, "the object of the site").to.equal(1);
        });
    });
});
