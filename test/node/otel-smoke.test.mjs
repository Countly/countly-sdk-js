// Smoke test of the OpenTelemetry bundles in a runtime without a window, as a web worker or a framework loads them: every
// module format gives the SDK itself, and telemetry arrives at a server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "dist");
const consumer = mkdtempSync(join(tmpdir(), "countly-otel-consumer-"));
writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", type: "commonjs" }));
const require = createRequire(join(consumer, "package.json"));

/**
 * Loads one of the bundles as a package of its format.
 * @param {string} file - the bundle's name
 * @returns {Promise<Object>} what it gives
 */
async function load(file) {
    if (file === "countly_otel_esm.js") {
        return (await import(pathToFileURL(join(dist, file)).href)).default;
    }
    copyFileSync(join(dist, file), join(consumer, file));
    return require(join(consumer, file));
}

/**
 * Starts a server that keeps the requests it gets.
 * @returns {Promise<Object>} url, requests and close
 */
function startServer() {
    const requests = [];
    const server = createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => (body += chunk)).on("end", () => {
            requests.push({ path: req.url, key: req.headers["x-countly-app-key"], body });
            res.writeHead(200, { "Content-Type": "application/json", Connection: "close" });
            res.end("{}");
        });
    });
    return new Promise((resolve) => server.listen(0, () => resolve({ url: "http://localhost:" + server.address().port, requests, close: () => server.close() })));
}

for (const file of ["countly_otel_esm.js", "countly_otel_cjs.js", "countly_otel_umd.js", "countly_otel_umd.min.js"]) {
    test(`${file} gives the SDK with Countly.otel and sends telemetry`, async() => {
        const Countly = await load(file);
        assert.equal(typeof Countly.init, "function");
        assert.equal(Countly.default, Countly);
        assert.equal(Countly.otel.startSpan("before init").traceparent(), "");
        const server = await startServer();
        try {
            const instance = Countly.init({ app_key: "OTEL_SMOKE", url: server.url, test_mode: true, otel: { autoInstrument: true, resourceAttributes: { "service.name": "smoke" } } });
            assert.equal(instance.otel, Countly.otel);
            Countly.otel.startSpan("smoke").end();
            Countly.otel.recordMetric("smoke.count", 2, { type: "counter" });
            Countly.otel.emitLog("smoke");
            await Countly.otel.flush();
            const sent = Object.fromEntries(server.requests.filter((request) => request.path.startsWith("/v2/v1/")).map((request) => [request.path, request]));
            assert.deepEqual(Object.keys(sent).sort(), ["/v2/v1/logs", "/v2/v1/metrics", "/v2/v1/traces"]);
            Object.values(sent).forEach((request) => assert.equal(request.key, "OTEL_SMOKE"));
            assert.equal(JSON.parse(sent["/v2/v1/traces"].body).resourceSpans[0].scopeSpans[0].spans[0].name, "smoke");
            assert.equal(JSON.parse(sent["/v2/v1/logs"].body).resourceLogs[0].scopeLogs[0].logRecords[0].body.stringValue, "smoke");
        }
        finally {
            Countly.halt();
            server.close();
        }
    });
}
