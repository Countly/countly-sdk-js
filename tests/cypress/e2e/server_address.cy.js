/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

var sent = [];
var lines = [];

// inits the SDK with a server address and keeps what it sends
function init(url, extra) {
    sent = [];
    lines = [];
    return Countly.init(Object.assign({
        app_key: hp.appKey,
        url: url,
        device_id: "device",
        fake_request_handler: (req) => {
            sent.push({ functionName: req.functionName, url: req.url, params: JSON.parse(JSON.stringify(req.params)) });
        },
        log_listener: (message, level) => lines.push(level + " " + message)
    }, extra || {}));
}

function errors(text) {
    return lines.filter((line) => line.indexOf("error [Countly] " + text) === 0);
}

function settingsRequest() {
    return sent.filter((req) => req.functionName === "server_config")[0];
}

describe("The server address given at init", () => {
    var origin = window.location.origin;
    // what the browser makes of a link on this page
    var folder = window.location.href.split("?")[0].replace(/[^/]*$/, "");
    var accepted = {
        "https://your.domain.count.ly": "https://your.domain.count.ly",
        "HTTP://127.0.0.1:8080/countly/": "HTTP://127.0.0.1:8080/countly",
        " https://your.domain.count.ly ": "https://your.domain.count.ly",
        "/countly": origin + "/countly",
        "/": origin,
        "//your.domain.count.ly": window.location.protocol + "//your.domain.count.ly",
        "countly": folder + "countly",
        "./countly/": folder + "countly",
        "../countly": folder.replace(/[^/]*\/$/, "") + "countly",
        "your.domain.count.ly": folder + "your.domain.count.ly"
    };
    Object.keys(accepted).forEach((url) => {
        it("takes [" + url + "]", () => {
            hp.haltAndClearStorage(() => {
                var instance = init(url);
                expect(instance.url).to.equal(accepted[url]);
                expect(settingsRequest().url).to.equal(accepted[url] + "/o/sdk");
                expect(errors("initialize")).to.deep.equal([]);
                var isPath = !/^( ?http|\/)/i.test(url);
                expect(lines.filter((line) => line.indexOf("so it is used as a path of this page:[" + accepted[url] + "]") !== -1).length, "warnings").to.equal(isPath ? 1 : 0);
            });
        });
    });

    it("reads a path as the page's base element says, as the browser does for every link", () => {
        hp.haltAndClearStorage(() => {
            var base = document.createElement("base");
            base.href = "https://base.count.ly/app/";
            document.head.appendChild(base);
            var paths = ["countly", "/countly"].map((url) => {
                var used = init(url).url;
                Countly.halt();
                return used;
            });
            document.head.removeChild(base);
            expect(paths).to.deep.equal(["https://base.count.ly/app/countly", "https://base.count.ly/countly"]);
        });
    });

    it("takes a URL object", () => {
        hp.haltAndClearStorage(() => {
            init(new URL("https://your.domain.count.ly/countly"));
            expect(settingsRequest().url).to.equal("https://your.domain.count.ly/countly/o/sdk");
        });
    });

    ["ftp://your.domain.count.ly", "localhost:3000/countly", "https://", "", null].forEach((url) => {
        it("does not start with [" + url + "], logs an error and keeps the page working", () => {
            hp.haltAndClearStorage(() => {
                init(url);
                Countly.track_sessions();
                Countly.track_pageview();
                Countly.add_event({ key: "lost" });
                cy.wait(1000).then(() => {
                    expect(sent).to.deep.equal([]);
                    expect(errors("initialize, ").length).to.equal(1);
                    expect(Countly._internals.getLocalQueues().requestQ).to.deep.equal([]);
                });
            });
        });
    });
});

describe("change_server_url", () => {
    it("takes the same addresses as init", () => {
        hp.haltAndClearStorage(() => {
            var instance = init("https://a.count.ly");
            Countly.change_server_url("/countly/");
            expect(instance.url).to.equal(window.location.origin + "/countly");
            Countly.change_server_url("//b.count.ly");
            expect(instance.url).to.equal(window.location.protocol + "//b.count.ly");
            Countly.change_server_url("c.count.ly");
            expect(instance.url).to.equal(window.location.protocol + "//b.count.ly");
            expect(errors("change_server_url").length).to.equal(1);
        });
    });
});

describe("The parameters every request has", () => {
    var base = ["app_key", "av", "device_id", "dow", "hour", "rr", "sdk_name", "sdk_version", "t", "timestamp", "tz"];

    it("are in the requests that do not wait in the queue", () => {
        hp.haltAndClearStorage(() => {
            init("https://your.domain.count.ly", { remote_config: true });
            Countly.get_available_feedback_widgets(() => { });
            Countly.enrollUserToAb(["key"]);
            cy.wait(500).then(() => {
                ["server_config", "get_available_feedback_widgets,", "enrollUserToAb", "[healthCheck]", "fetch_remote_config_explicit"].forEach((name) => {
                    var request = sent.filter((req) => req.functionName === name)[0];
                    expect(request, name).to.be.an("object");
                    expect(Object.keys(request.params), name).to.include.members(base);
                    expect(request.params.tz, name).to.equal(-new Date().getTimezoneOffset());
                });
                expect(settingsRequest().params, "the settings are the same for every location").to.not.have.any.keys("location", "country_code", "city", "ip_address");
            });
        });
    });

    it("count the requests that wait in the queue", () => {
        hp.haltAndClearStorage(() => {
            init("https://your.domain.count.ly", { test_mode: true });
            cy.wait(1500).then(() => {
                Countly.user_details({ name: "a" });
                Countly.userData.save();
                var waiting = Countly._internals.getLocalQueues().requestQ.length;
                expect(waiting).to.be.greaterThan(0);
                Countly.get_available_feedback_widgets(() => { });
                expect(sent[sent.length - 1].params.rr).to.equal(waiting);
            });
        });
    });
});

describe("A device ID from the page address", () => {
    it("has a type of its own", () => {
        hp.haltAndClearStorage(() => {
            init("https://your.domain.count.ly", { device_id: undefined, getSearchQuery: () => "?cly_device_id=from_link" });
            expect(Countly.get_device_id()).to.equal("from_link");
            expect(Countly.get_device_id_type()).to.equal(Countly.DeviceIdType.URL_PROVIDED);
            expect(Countly.DeviceIdType.URL_PROVIDED).to.equal(3);
        });
    });

    ["", "%5BCLY%5D_temp_id"].forEach((value) => {
        it("is not used when it is [" + value + "]", () => {
            hp.haltAndClearStorage(() => {
                init("https://your.domain.count.ly", { device_id: undefined, getSearchQuery: () => "?cly_device_id=" + value });
                expect(Countly.get_device_id()).to.have.length(36);
                expect(Countly.get_device_id_type()).to.equal(Countly.DeviceIdType.SDK_GENERATED);
                expect(settingsRequest().params.device_id).to.equal(Countly.get_device_id());
            });
        });
    });
});

describe("change_app_key", () => {
    function viewStarts() {
        return hp.waitingQueues().requestQ.filter((r) => r.events)
            .flatMap((r) => JSON.parse(r.events).map((e) => Object.assign({ app: r.app_key }, e)))
            .concat(Countly._internals.getLocalQueues().eventQ.map((e) => Object.assign({ app: "in the event queue" }, e)))
            .filter((e) => e.key === "[CLY]_view" && e.segmentation.visit === 1)
            .map((e) => e.app + " " + e.segmentation.name);
    }

    it("starts a view for the page that is open in the new app, with automatic view tracking", () => {
        hp.haltAndClearStorage(() => {
            init("https://your.domain.count.ly", { test_mode: true, test_mode_eq: true, enable_automatic_view_tracking: true, getViewName: () => "page" });
            Countly.change_app_key("other_app");
            cy.wait(1500).then(() => {
                expect(viewStarts()).to.deep.equal([hp.appKey + " page", "in the event queue page"]);
            });
        });
    });

    it("starts no view when the site records its views itself", () => {
        hp.haltAndClearStorage(() => {
            init("https://your.domain.count.ly", { test_mode: true, test_mode_eq: true });
            Countly.track_pageview("page");
            Countly.change_app_key("other_app");
            cy.wait(1500).then(() => {
                expect(viewStarts()).to.deep.equal([hp.appKey + " page"]);
            });
        });
    });
});
