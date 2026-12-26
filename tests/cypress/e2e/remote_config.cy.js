/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

// answers remote config requests with the given response and every other request with success
function initWithRemoteConfigAnswer(answer, extra) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true,
        debug: true,
        fake_request_handler: (req) => {
            if (req.functionName === "fetch_remote_config_explicit") {
                return answer;
            }
            return { status: 200, responseText: "{\"result\":\"Success\"}" };
        }
    }, extra || {}));
}

function fetchAndRecord(calls) {
    Countly.fetch_remote_config((err, configs) => {
        calls.push({ err: err, configs: configs });
    });
}

// records the parameters of remote config requests and the counters of health checks
function initRecording(extra, rcRequests, healthChecks) {
    Countly.init(Object.assign({
        manual_session_control: true,
        app_key: "TEST_APP_KEY",
        url: "https://your.domain.count.ly",
        test_mode: true,
        fake_request_handler: (req) => {
            if (req.functionName === "fetch_remote_config_explicit") {
                rcRequests.push(req.params);
                return { status: 200, responseText: "{\"color\":\"red\"}" };
            }
            if (req.functionName === "[healthCheck]") {
                healthChecks.push(JSON.parse(req.params.hc));
            }
            return { status: 200, responseText: "{\"result\":\"Success\"}" };
        }
    }, extra));
}

describe("Remote config callback", () => {
    it("is called with the configs when the fetch succeeds", () => {
        var calls = [];
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 200, responseText: "{\"color\":\"red\"}" });
            fetchAndRecord(calls);
            cy.wait(1500).then(() => {
                expect(calls.length).to.equal(1);
                expect(calls[0].err).to.not.be.ok;
                expect(calls[0].configs).to.deep.equal({ color: "red" });
            });
        });
    });

    it("is called with an error and the stored configs when the request fails", () => {
        var calls = [];
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 500, responseText: "{\"result\":\"Error\"}" });
            fetchAndRecord(calls);
            cy.wait(1500).then(() => {
                expect(calls.length).to.equal(1);
                expect(calls[0].err).to.be.an("error");
                expect(calls[0].configs).to.be.an("object");
            });
        });
    });

    it("is called with an error when the answer cannot be read", () => {
        var calls = [];
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 200, responseText: "not json" });
            fetchAndRecord(calls);
            cy.wait(1500).then(() => {
                expect(calls.length).to.equal(1);
                expect(calls[0].err).to.be.an("error");
            });
        });
    });

    it("is called with an error when networking is switched off", () => {
        var calls = [];
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 200, responseText: "{\"color\":\"red\"}" }, { behavior_settings: { c: { networking: false } }, disable_sdk_behavior_settings_updates: true });
            fetchAndRecord(calls);
            cy.wait(1500).then(() => {
                expect(calls.length).to.equal(1);
                expect(calls[0].err).to.be.an("error");
            });
        });
    });
});

describe("Remote config request", () => {
    it("uses the current API without A/B test enrollment by default", () => {
        var rcRequests = [];
        var healthChecks = [];
        hp.haltAndClearStorage(() => {
            initRecording({}, rcRequests, healthChecks);
            Countly.fetch_remote_config();
            cy.wait(1500).then(() => {
                expect(rcRequests.length).to.equal(1);
                expect(rcRequests[0].method).to.equal("rc");
                expect(rcRequests[0].oi).to.equal(0);
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                // the only warning is the test_mode one
                expect(healthChecks.map((hc) => hc.wl)).to.deep.equal([1]);
            });
        });
    });

    it("uses the current API without A/B test enrollment when automatic opt-in is off", () => {
        var rcRequests = [];
        var healthChecks = [];
        hp.haltAndClearStorage(() => {
            initRecording({ rc_automatic_optin_for_ab: false }, rcRequests, healthChecks);
            Countly.fetch_remote_config();
            cy.wait(1500).then(() => {
                expect(rcRequests.length).to.equal(1);
                expect(rcRequests[0].method).to.equal("rc");
                expect(rcRequests[0].oi).to.equal(0);
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                expect(healthChecks.map((hc) => hc.wl)).to.deep.equal([1]);
            });
        });
    });

    it("enrolls in A/B tests when automatic opt-in is on", () => {
        var rcRequests = [];
        var healthChecks = [];
        hp.haltAndClearStorage(() => {
            initRecording({ rc_automatic_optin_for_ab: true }, rcRequests, healthChecks);
            Countly.fetch_remote_config();
            cy.wait(1500).then(() => {
                expect(rcRequests.length).to.equal(1);
                expect(rcRequests[0].method).to.equal("rc");
                expect(rcRequests[0].oi).to.equal(1);
            });
        });
    });

    it("leaves the legacy API, which always enrolls, when automatic opt-in is turned off", () => {
        var rcRequests = [];
        var healthChecks = [];
        hp.haltAndClearStorage(() => {
            initRecording({ use_explicit_rc_api: false, rc_automatic_optin_for_ab: false }, rcRequests, healthChecks);
            Countly.fetch_remote_config();
            cy.wait(1500).then(() => {
                expect(rcRequests.length).to.equal(1);
                expect(rcRequests[0].method).to.equal("rc");
                expect(rcRequests[0].oi).to.equal(0);
            });
        });
    });

    it("uses the legacy API and warns when use_explicit_rc_api is false", () => {
        var rcRequests = [];
        var healthChecks = [];
        hp.haltAndClearStorage(() => {
            initRecording({ use_explicit_rc_api: false }, rcRequests, healthChecks);
            Countly.fetch_remote_config();
            cy.wait(1500).then(() => {
                expect(rcRequests.length).to.equal(1);
                expect(rcRequests[0].method).to.equal("fetch_remote_config");
                expect(rcRequests[0]).to.not.have.property("oi");
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                // the test_mode warning, the legacy API warning of init and the one of the legacy fetch, all logged before the
                // health check of the page load goes out
                expect(healthChecks.map((hc) => hc.wl)).to.deep.equal([3]);
            });
        });
    });
});

describe("Remote config values after a device ID change", () => {
    it("deletes the stored values at a change without merge, also when remote config is not downloaded automatically", () => {
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 200, responseText: JSON.stringify({ color: "red" }) });
            cy.wait(1200).then(() => {
                Countly.fetch_remote_config();
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                Countly.change_id("next_user");
                expect(Countly.get_remote_config()).to.deep.equal({});
                expect(JSON.parse(localStorage.getItem("TEST_APP_KEY/cly_remote_configs"))).to.deep.equal({});
            });
        });
    });
    it("deletes the stored values at a change with merge, also when remote config is not downloaded automatically", () => {
        hp.haltAndClearStorage(() => {
            initWithRemoteConfigAnswer({ status: 200, responseText: JSON.stringify({ color: "red" }) });
            cy.wait(1200).then(() => {
                Countly.fetch_remote_config();
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                Countly.change_id("logged_in_user", true);
                expect(Countly.get_remote_config()).to.deep.equal({});
                expect(JSON.parse(localStorage.getItem("TEST_APP_KEY/cly_remote_configs"))).to.deep.equal({});
            });
        });
    });
    it("ignores an answer for the previous device ID that arrives after the change, and its callback gets an error", () => {
        cy.intercept("https://slow.count.ly/**", (req) => {
            var params = new URLSearchParams(typeof req.body === "string" ? req.body : "");
            var forRc = params.get("method") === "rc";
            req.reply({ delay: forRc ? 1500 : 0, statusCode: 200, body: forRc ? { color: "red" } : { result: "Success" } });
        });
        var calls = [];
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: "TEST_APP_KEY", url: "https://slow.count.ly", device_id: "first_user", enable_orientation_tracking: false });
            cy.wait(1200).then(() => {
                fetchAndRecord(calls);
                Countly.change_id("next_user");
            });
            cy.wait(2500).then(() => {
                expect(calls).to.have.length(1);
                expect(calls[0].err).to.be.an("error");
                expect(Countly.get_remote_config()).to.deep.equal({});
            });
        });
    });
});

describe("Automatic remote config downloads after consent and after offline mode", () => {
    it("downloads remote config once the remote-config consent is given after init", () => {
        var rcRequests = [];
        hp.haltAndClearStorage(() => {
            initRecording({ require_consent: true, remote_config: true }, rcRequests, []);
            cy.wait(1200).then(() => {
                expect(rcRequests, "without the consent").to.have.length(0);
                Countly.add_consent("remote-config");
                cy.wait(500).then(() => {
                    expect(rcRequests).to.have.length(1);
                    expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
                });
            });
        });
    });

    it("downloads remote config only once when the consents init option gives the remote-config consent", () => {
        var rcRequests = [];
        hp.haltAndClearStorage(() => {
            initRecording({ require_consent: true, consents: ["remote-config"], remote_config: true }, rcRequests, []);
            Countly.add_consent("remote-config");
            cy.wait(1500).then(() => {
                expect(rcRequests).to.have.length(1);
            });
        });
    });

    it("downloads remote config once offline mode ends", () => {
        var rcRequests = [];
        hp.haltAndClearStorage(() => {
            initRecording({ offline_mode: true, remote_config: true }, rcRequests, []);
            cy.wait(1200).then(() => {
                expect(rcRequests, "in offline mode").to.have.length(0);
                Countly.disable_offline_mode("real_user");
                cy.wait(500).then(() => {
                    expect(rcRequests).to.have.length(1);
                    expect(rcRequests[0].device_id).to.equal("real_user");
                });
            });
        });
    });
});

describe("Remote config keys", () => {
    it("are sent as one list when the site gives both the keys to fetch and the keys to leave out", () => {
        var requests = [];
        hp.haltAndClearStorage(() => {
            initRecording({}, requests, []);
            Countly.fetch_remote_config(["a", "b"], ["b", "c"]);
            Countly.fetch_remote_config(["a"], null);
            Countly.fetch_remote_config(null, ["b"]);
            expect(requests.map((params) => [params.keys, params.omit_keys])).to.deep.equal([["[\"a\"]", undefined], ["[\"a\"]", undefined], [undefined, "[\"b\"]"]]);
        });
    });

    it("are not asked for when every key to fetch is also one to leave out", () => {
        var requests = [];
        var answers = [];
        hp.haltAndClearStorage(() => {
            initRecording({}, requests, []);
            Countly.fetch_remote_config();
            Countly.fetch_remote_config(["a"], ["a"], (error, values) => answers.push([error, values]));
            expect(requests.length).to.equal(1);
            expect(answers).to.deep.equal([[null, { color: "red" }]]);
        });
    });
});
