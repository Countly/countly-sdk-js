// Smoke test for consumers that are not a browser page: bundlers, frameworks and web workers load the
// built bundles, so every module format must import and the SDK must run without a window.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { mkdtempSync, copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist");

// This package is "type": "module", so Node would parse the .js CJS and UMD bundles as ES modules
// from inside it. A CommonJS consumer (or a bundler) sees them as scripts, which is what is emulated
// here by requiring copies from a CommonJS package.
const consumer = mkdtempSync(join(tmpdir(), "countly-consumer-"));
writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", type: "commonjs" }));
for (const file of ["countly_cjs.js", "countly_umd.js"]) {
    copyFileSync(join(dist, file), join(consumer, file));
}
const require = createRequire(join(consumer, "package.json"));

// import() takes a URL: a Windows path such as C:\dist would be read as a URL with the scheme "c:"
const esm = (await import(pathToFileURL(join(dist, "countly_esm.js")).href)).default;
const cjs = require(join(consumer, "countly_cjs.js"));
const umd = require(join(consumer, "countly_umd.js"));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (const [format, Countly] of [["esm", esm], ["cjs", cjs], ["umd", umd]]) {
    test(`${format} bundle exposes the SDK entry points`, () => {
        assert.equal(typeof Countly.init, "function");
        assert.equal(typeof Countly.serialize, "function");
        assert.equal(typeof Countly.deserialize, "function");
        assert.equal(typeof Countly.DeviceIdType, "object");
    });
}

for (const [format, Countly] of [["cjs", cjs], ["umd", umd]]) {
    test(`${format} bundle: require() hands out the SDK itself, and Countly.default, kept for earlier code, is the same object`, () => {
        assert.equal(Countly.default, Countly);
        assert.equal(Countly.__esModule, true);
        assert.deepEqual(Object.keys(Countly).filter((key) => key === "default" || key === "__esModule"), []);
    });
}

test("a bundled copy that finds an older copy's global, with a listed Countly.default, hides it", () => {
    const older = { q: [] };
    older.default = older;
    globalThis.Countly = older;
    try {
        const copy = join(consumer, "countly_cjs_second_copy.js");
        copyFileSync(join(dist, "countly_cjs.js"), copy);
        const bundled = require(copy);
        assert.equal(bundled, older);
        assert.deepEqual(Object.keys(bundled).filter((key) => key === "default"), []);
    }
    finally {
        delete globalThis.Countly;
    }
});

test("outside a page and a web worker, the functions exist before init, ignore the calls and keep nothing", async () => {
    const copies = [(await import(pathToFileURL(join(dist, "countly_esm.js")).href + "?before-init")).default];
    for (const file of ["countly_cjs.js", "countly_umd.js"]) {
        const copy = join(consumer, "before_init_" + file);
        copyFileSync(join(dist, file), copy);
        copies.push(require(copy));
    }
    for (const Countly of copies) {
        assert.equal(typeof Countly.add_event, "function");
        assert.equal(typeof Countly.userData.set, "function");
        assert.equal(typeof Countly.content.enterContentZone, "function");
        assert.equal(Countly.get_device_id(), undefined);
        assert.equal(Countly.check_consent("events"), false);
        assert.match(Countly.sdk_version(), /^\d+\.\d+\.\d+$/);
        const kept = Countly.q.length;
        Countly.add_event({ key: "before_init", count: 1 });
        Countly.userData.set("plan", "pro");
        Countly.track_pageview("page");
        assert.equal(Countly.q.length, kept, "a call made where the SDK never starts is not kept");
        const ignored = "The SDK is not initialized, so this call is ignored";
        assert.deepEqual(await Countly.enable_push_notifications(), { subscribed: false, reason: "error", error: ignored });
        assert.deepEqual(await Countly.disable_push_notifications(), { unsubscribed: false, reason: "error", error: ignored });
        assert.equal(Countly.q.length, kept, "an ignored web push call is not kept either");
    }
});

test("an ES module importing the CommonJS and UMD bundles gets the SDK as the default export", async () => {
    for (const file of ["countly_cjs.js", "countly_umd.js"]) {
        const imported = (await import(pathToFileURL(join(consumer, file)).href)).default;
        assert.equal(imported, require(join(consumer, file)), file);
        assert.equal(typeof imported.init, "function", file);
    }
});

test("runs in a runtime without a window and delivers events through the request path", async () => {
    const Countly = esm;
    const seen = [];
    Countly.init({
        app_key: "SMOKE_APP_KEY",
        url: "https://smoke.count.ly",
        debug: false,
        fake_request_handler: (req) => {
            seen.push(req);
            if (req.functionName === "server_config") {
                return { status: 200, responseText: JSON.stringify({ v: 2, t: 1, c: {}, lg: { e: false } }) };
            }
            return { status: 200, responseText: '{"result":"Success"}' };
        }
    });
    try {
        assert.equal(Countly.sdk_name(), "javascript_native_web");
        assert.match(Countly.sdk_version(), /^\d+\.\d+\.\d+$/);
        assert.ok(Countly.get_device_id(), "a device id is generated without a browser");

        Countly.add_event({ key: "smoke_event", count: 1, segmentation: { runtime: "node" } });
        Countly.user_details({ name: "Smoke" });
        // the heartbeat drains the event queue and sends the request queue on its own
        await wait(1500);

        const sc = seen.find((req) => req.functionName === "server_config");
        assert.ok(sc, "the server config was fetched");
        assert.equal(sc.params.app_key, "SMOKE_APP_KEY");

        const sent = seen.filter((req) => req.functionName === "send_request_queue").map((req) => req.params);
        const eventRequest = sent.find((params) => typeof params.events === "string");
        assert.ok(eventRequest, "the event batch went out");
        assert.equal(JSON.parse(eventRequest.events)[0].key, "smoke_event");
        assert.ok(sent.some((params) => typeof params.user_details === "string"), "user details went out");
        sent.forEach((params) => {
            assert.equal(params.app_key, "SMOKE_APP_KEY");
            assert.equal(params.sdk_name, "javascript_native_web");
        });

        assert.equal(Countly._internals.getLogGatheringState().enabled, false, "not gathered without a directive");
    }
    finally {
        Countly.halt();
    }
});
