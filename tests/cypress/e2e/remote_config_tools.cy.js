/* eslint-disable require-jsdoc */
var Countly = require("../../../dist/legacy/index.cjs");
var hp = require("../support/helper");

/**
 * Starts the SDK against a server that answers each /o/sdk method with the body answers gives and every /i request with
 * success, and collects the methods of the requests that carry one
 * @param {Object} answers - the answer body per /o/sdk method
 * @param {Array} methods - collects "method key variant" of each request with a method
 * @param {Object} options - more init options
 */
function initWithServer(answers, methods, options) {
    cy.intercept("POST", "https://test.count.ly/o/sdk*", (req) => {
        var method = new URLSearchParams(req.body).get("method");
        methods.push(method);
        req.reply({ statusCode: 200, body: Object.prototype.hasOwnProperty.call(answers, method) ? answers[method] : {} });
    });
    cy.intercept("POST", "https://test.count.ly/i*", (req) => {
        var params = new URLSearchParams(req.body);
        if (params.get("method")) {
            methods.push([params.get("method"), params.get("key"), params.get("variant")].join(" "));
        }
        req.reply({ statusCode: 200, body: { result: "Success" } });
    });
    cy.then(() => {
        Countly.init(Object.assign({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", device_id: "visitor" }, options));
    });
}

describe("Remote config and A/B testing tools", () => {
    it("exitABTestsForKeys queues an ab_opt_out request for the keys, and for every test without keys", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", test_mode: true });
            Countly.remoteConfig.exitABTestsForKeys(["a", "b"]);
            Countly.remoteConfig.exitABTestsForKeys();
            cy.wait(1500).then(() => {
                var exits = hp.waitingQueues().requestQ.filter((req) => req.method === "ab_opt_out").map((req) => req.keys);
                expect(exits).to.deep.equal(["[\"a\",\"b\"]", undefined]);
            });
        });
    });

    it("exitABTestsForKeys leaves out the keys that are not valid, and ignores the call when no key is valid", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", test_mode: true });
            Countly.remoteConfig.exitABTestsForKeys("color");
            Countly.remoteConfig.exitABTestsForKeys([1, ""]);
            Countly.remoteConfig.exitABTestsForKeys(["a", 1, ""]);
            Countly.remoteConfig.exitABTestsForKeys([]);
            cy.wait(1500).then(() => {
                var exits = hp.waitingQueues().requestQ.filter((req) => req.method === "ab_opt_out").map((req) => req.keys);
                expect(exits).to.deep.equal(["[\"a\"]", undefined]);
            });
        });
    });

    it("runs the remoteConfig calls pushed to Countly.q", () => {
        hp.haltAndClearStorage(() => {
            Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", test_mode: true });
            Countly.q.push(["remoteConfig.exitABTestsForKeys", ["color"]]);
            Countly._internals.processAsyncQueue();
            cy.wait(1500).then(() => {
                var exits = hp.waitingQueues().requestQ.filter((req) => req.method === "ab_opt_out").map((req) => req.keys);
                expect(exits).to.deep.equal(["[\"color\"]"]);
            });
        });
    });

    it("calls the registered download callbacks after every download until they are removed", () => {
        var methods = [];
        var calls = [];
        var callback = (result, error, fullValueUpdate, values) => calls.push([result, error, fullValueUpdate, values]);
        hp.haltAndClearStorage(() => {
            initWithServer({ rc: { color: "red" } }, methods, {});
            cy.then(() => {
                Countly.remoteConfig.registerDownloadCallback(callback);
                Countly.fetch_remote_config();
            });
            cy.window({ timeout: 5000 }).should(() => {
                expect(calls).to.deep.equal([["Success", null, true, { color: { value: "red", isCurrentUsersData: true } }]]);
            });
            cy.then(() => {
                Countly.remoteConfig.removeDownloadCallback(callback);
                Countly.fetch_remote_config();
            });
            cy.wait(1500).then(() => {
                expect(calls, "no call after the removal").to.have.length(1);
            });
        });
    });

    it("tells the registered callbacks whether all values were replaced, and gives Error or NetworkIssue when a download fails", () => {
        var calls = [];
        var answer = { statusCode: 200, body: { color: "red" } };
        hp.haltAndClearStorage(() => {
            cy.intercept("POST", "https://test.count.ly/o/sdk*", (req) => {
                if (answer === "network") {
                    req.destroy();
                }
                else {
                    req.reply(answer);
                }
            });
            cy.then(() => {
                Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", device_id: "visitor" });
                Countly.remoteConfig.registerDownloadCallback((result, error, fullValueUpdate, values) => calls.push([result, error, fullValueUpdate, values]));
                Countly.fetch_remote_config(["color"]);
            });
            cy.window({ timeout: 5000 }).should(() => {
                expect(calls).to.deep.equal([["Success", null, false, { color: { value: "red", isCurrentUsersData: true } }]]);
            });
            cy.then(() => {
                answer = { statusCode: 500, body: { result: "Server error" } };
                Countly.fetch_remote_config();
            });
            cy.window({ timeout: 5000 }).should(() => {
                expect(calls[1]).to.deep.equal(["Error", "Remote config could not be fetched", true, {}]);
            });
            cy.then(() => {
                answer = "network";
                Countly.fetch_remote_config();
            });
            cy.window({ timeout: 10000 }).should(() => {
                expect(calls[2]).to.deep.equal(["NetworkIssue", "Remote config could not be fetched", true, {}]);
            });
        });
    });

    it("gives Error when the server answers an A/B testing call with an error, and NetworkIssue when it can not be reached", () => {
        var results = [];
        var answer = { statusCode: 400, body: { result: "Variant not found" } };
        hp.haltAndClearStorage(() => {
            cy.intercept("POST", "https://test.count.ly/i*", (req) => {
                if (answer === "network") {
                    req.destroy();
                }
                else {
                    req.reply(answer);
                }
            });
            cy.then(() => {
                Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", device_id: "visitor" });
                Countly.remoteConfig.testingEnrollIntoVariant("color", "typo", (result, error) => results.push([result, error]));
            });
            cy.window({ timeout: 5000 }).should(() => {
                expect(results).to.deep.equal([["Error", "Variant not found"]]);
            });
            cy.then(() => {
                answer = "network";
                Countly.remoteConfig.testingEnrollIntoVariant("color", "blue", (result, error) => results.push([result, error]));
            });
            cy.window({ timeout: 10000 }).should(() => {
                expect(results[1]).to.deep.equal(["NetworkIssue", "The server could not be reached"]);
            });
        });
    });

    it("gives Error to the A/B testing calls while the server's behavior settings turn networking off", () => {
        hp.haltAndClearStorage(() => {
            var results = [];
            Countly.init({ app_key: hp.appKey, url: "https://test.count.ly", device_id: "visitor", behavior_settings: { c: { networking: false } } });
            Countly.remoteConfig.testingDownloadVariantInformation((result) => results.push(result));
            Countly.remoteConfig.testingDownloadExperimentInformation((result) => results.push(result));
            Countly.remoteConfig.testingEnrollIntoVariant("k", "v", (result) => results.push(result));
            expect(results).to.deep.equal(["Error", "Error", "Error"]);
        });
    });

    it("clearAll deletes the stored values", () => {
        var methods = [];
        hp.haltAndClearStorage(() => {
            initWithServer({ rc: { color: "red" } }, methods, {});
            cy.then(() => Countly.fetch_remote_config());
            cy.window({ timeout: 5000 }).should(() => {
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
            });
            cy.then(() => {
                Countly.remoteConfig.clearAll();
                expect(Countly.get_remote_config()).to.deep.equal({});
                expect(JSON.parse(localStorage.getItem(hp.appKey + "/cly_remote_configs"))).to.deep.equal({});
            });
        });
    });

    it("downloads the variants, which testingGetAllVariants and testingGetVariantsForKey give by name", () => {
        var methods = [];
        var results = [];
        hp.haltAndClearStorage(() => {
            initWithServer({ ab_fetch_variants: { key1: [{ name: "v1", value: 1 }, { name: "v2", value: 2 }] } }, methods, {});
            cy.then(() => Countly.remoteConfig.testingDownloadVariantInformation((result, error) => results.push([result, error])));
            cy.window({ timeout: 5000 }).should(() => {
                expect(results).to.deep.equal([["Success", null]]);
            });
            cy.then(() => {
                expect(methods).to.include("ab_fetch_variants");
                expect(Countly.remoteConfig.testingGetAllVariants()).to.deep.equal({ key1: ["v1", "v2"] });
                expect(Countly.remoteConfig.testingGetVariantsForKey("key1")).to.deep.equal(["v1", "v2"]);
                expect(Countly.remoteConfig.testingGetVariantsForKey("unknown")).to.equal(null);
            });
        });
    });

    it("downloads the experiment information, which testingGetAllExperimentInfo gives by experiment ID", () => {
        var methods = [];
        var results = [];
        var experiment = { id: "e1", name: "Experiment", description: "About it", currentVariant: "A", variants: { A: { color: "red" }, B: { color: "blue" } } };
        hp.haltAndClearStorage(() => {
            initWithServer({ ab_fetch_experiments: [experiment] }, methods, {});
            cy.then(() => Countly.remoteConfig.testingDownloadExperimentInformation((result, error) => results.push([result, error])));
            cy.window({ timeout: 5000 }).should(() => {
                expect(results).to.deep.equal([["Success", null]]);
            });
            cy.then(() => {
                expect(Countly.remoteConfig.testingGetAllExperimentInfo()).to.deep.equal({
                    e1: { experimentID: "e1", experimentName: "Experiment", experimentDescription: "About it", currentVariant: "A", variants: { A: { color: "red" }, B: { color: "blue" } } }
                });
            });
        });
    });

    it("enrolls into a variant with a direct request and deletes the values it held", () => {
        var methods = [];
        var results = [];
        hp.haltAndClearStorage(() => {
            initWithServer({ rc: { color: "red" } }, methods, {});
            cy.then(() => Countly.fetch_remote_config());
            cy.window({ timeout: 5000 }).should(() => {
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
            });
            cy.then(() => Countly.remoteConfig.testingEnrollIntoVariant("color", "blue", (result, error) => results.push([result, error])));
            cy.window({ timeout: 5000 }).should(() => {
                expect(results).to.deep.equal([["Success", null]]);
                expect(methods).to.include("ab_enroll_variant color blue");
                expect(Countly.get_remote_config(), "the values no longer match the variant").to.deep.equal({});
            });
        });
    });

    it("downloads the values again after an enrollment when the remote_config option downloads them by itself", () => {
        var methods = [];
        var results = [];
        hp.haltAndClearStorage(() => {
            initWithServer({ rc: { color: "red" } }, methods, { remote_config: true });
            cy.window({ timeout: 5000 }).should(() => {
                expect(methods.filter((method) => method === "rc"), "the download at init").to.have.length(1);
            });
            cy.then(() => Countly.remoteConfig.testingEnrollIntoVariant("color", "blue", (result) => results.push(result)));
            cy.window({ timeout: 5000 }).should(() => {
                expect(results).to.deep.equal(["Success"]);
                expect(methods.filter((method) => method === "rc"), "downloaded again").to.have.length(2);
                expect(Countly.get_remote_config()).to.deep.equal({ color: "red" });
            });
        });
    });

    it("gives Error to the testing calls while the device ID is temporary", () => {
        hp.haltAndClearStorage(() => {
            var results = [];
            Countly.init({ manual_session_control: true, app_key: hp.appKey, url: "https://test.count.ly", offline_mode: true });
            Countly.remoteConfig.testingDownloadVariantInformation((result) => results.push(result));
            Countly.remoteConfig.testingDownloadExperimentInformation((result) => results.push(result));
            Countly.remoteConfig.testingEnrollIntoVariant("k", "v", (result) => results.push(result));
            expect(results).to.deep.equal(["Error", "Error", "Error"]);
        });
    });
});
