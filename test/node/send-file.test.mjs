// The SDK's function for a request with a file, against a real HTTP server: what goes over the wire, and what comes back.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createOutbox } from "../../modules/recording/outbox.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const Countly = (await import(pathToFileURL(join(root, "Countly.js")).href)).default;
const ADDRESS = "/i/files/part";
const BYTES = gzipSync("the contents");
const file = { field: "part", name: "part.gz", blob: new Blob([BYTES], { type: "application/gzip" }) };
const user = { device_id: "ada", t: 1 };

const received = [];
let answer = null;
const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
        if (req.url.startsWith(ADDRESS)) {
            received.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
            answer(req, res);
            return;
        }
        res.end("{\"result\":\"Success\"}");
    });
});
const say = (status, text) => (req, res) => {
    res.writeHead(status);
    res.end(text);
};

/** The parts of a form in the order they arrived, read from its bytes: {head, name, value}, the value as bytes */
function partsOf(request) {
    const boundary = /^multipart\/form-data; boundary=(\S+)$/.exec(request.headers["content-type"])[1];
    const text = request.body.toString("latin1");
    const parts = text.split("--" + boundary);
    assert.equal(parts.shift(), "");
    assert.equal(parts.pop().trim(), "--");
    return parts.map((part) => {
        const end = part.indexOf("\r\n\r\n");
        const head = part.slice(2, end).split("\r\n");
        return { head, name: /name="([^"]*)"/.exec(head[0])[1], value: Buffer.from(part.slice(end + 4, -2), "latin1") };
    });
}

/** Sends a file, with a device ID of its own when one is given, and gives what came back */
function send(fields = {}, from = user) {
    return new Promise((resolve) => {
        assert.equal(Countly._internals.recording.sendFile(ADDRESS, from, fields, file, (...back) => resolve(back)), true);
    });
}

/** Starts the SDK with its requests going to the server */
function start(config) {
    received.length = 0;
    answer = say(200, "{\"result\":\"Success\"}");
    Countly.init({ app_key: "app", url: `http://127.0.0.1:${server.address().port}/`, device_id: "someone", app_version: "3.1", manual_session_control: true, storage: "none", ...config });
}

/**
 * Timers that run when the test lets time pass, for the SDK and the recorder alone: they take them for what zone.js keeps
 * @returns {Object} {now: ms, seconds(): since the start, pass(ms)}
 */
function ownTimers(t) {
    const waiting = new Set();
    const names = { setTimeout: "own setTimeout", clearTimeout: "own clearTimeout" };
    const start = 1_000_000;
    const clock = {
        now: start,
        seconds: () => (clock.now - start) / 1000,
        pass: (ms) => {
            clock.now += ms;
            [...waiting].filter((timer) => timer.at <= clock.now).forEach((timer) => {
                waiting.delete(timer);
                timer.run();
            });
        }
    };
    globalThis.Zone = { __symbol__: (name) => names[name] };
    globalThis[names.setTimeout] = (run, ms) => {
        const timer = { run, at: clock.now + ms };
        waiting.add(timer);
        return timer;
    };
    globalThis[names.clearTimeout] = (timer) => waiting.delete(timer);
    t.after(() => {
        delete globalThis.Zone;
    });
    return clock;
}

before(() => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve)));
after(() => server.close());
afterEach(() => Countly.halt());

for (const salt of [undefined, "pepper"]) {
    test(`sends the base parameters, the given fields and the file, in this order ${salt ? "with the checksum of the fields before the file" : "and no checksum without a salt"}`, async() => {
        start({ salt });
        const from = Date.now();
        // the browser sends a line break as CRLF
        await send({ zeta: "o'neil & s\u00f6n=1+1 100%", alpha: 0, json: JSON.stringify({ a: "1\n2" }) }, { device_id: "two\nlines", t: 1 });
        const [request] = received;
        assert.equal(request.method + " " + request.url, "POST " + ADDRESS);
        const parts = partsOf(request);
        const sent = parts.map((part) => part.name);
        assert.deepEqual(sent, ["app_key", "device_id", "sdk_name", "sdk_version", "t", "av", "timestamp", "hour", "dow", "tz", "rr", "zeta", "alpha", "json", ...salt ? ["checksum256"] : [], "part"]);

        const last = parts.pop();
        assert.deepEqual(last.head, ["Content-Disposition: form-data; name=\"part\"; filename=\"part.gz\"", "Content-Type: application/gzip"]);
        assert.deepEqual(last.value, BYTES);
        parts.forEach((part) => assert.deepEqual(part.head, [`Content-Disposition: form-data; name="${part.name}"`], "a text field has no type"));

        const fields = Object.fromEntries(parts.map((part) => [part.name, part.value.toString()]));
        const now = new Date();
        assert.ok(Number(fields.timestamp) >= from && Number(fields.timestamp) <= Date.now());
        assert.deepEqual({ ...fields, timestamp: 0, hour: 0, checksum256: 0 }, {
            app_key: "app", device_id: "two\r\nlines", timestamp: 0, hour: 0, dow: String(now.getDay()), tz: String(-now.getTimezoneOffset()),
            sdk_name: fields.sdk_name, sdk_version: Countly.sdk_version(), av: "3.1", t: "1", rr: "0",
            zeta: "o'neil & s\u00f6n=1+1 100%", alpha: "0", json: "{\"a\":\"1\\n2\"}", checksum256: 0
        });
        assert.match(fields.sdk_name, /^javascript_native_/);
        if (salt) {
            const signed = parts.slice(0, -1).map((part) => part.name + "=" + part.value.toString()).join("&");
            assert.equal(fields.checksum256, createHash("sha256").update(signed + salt).digest("hex").toUpperCase());
        }
    });
}

test("makes the base parameters and the checksum again each time", async() => {
    start({ salt: "pepper" });
    await send();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await send();
    const [first, second] = received.map((request) => Object.fromEntries(partsOf(request).map((part) => [part.name, part.value.toString()])));
    assert.ok(Number(second.timestamp) >= Number(first.timestamp) + 15);
    assert.notEqual(second.checksum256, first.checksum256);
});

test("has the headers of the site, but for the type of the body", async() => {
    start({ headers: { "x-token": "abc", "content-type": "text/plain" } });
    await send();
    assert.equal(received[0].headers["x-token"], "abc");
    assert.equal(partsOf(received[0])[0].name, "app_key");
});

const RESULT = JSON.stringify({ result: "said" });
const PAGE = "<html>Something</html>";
// what the server answers to the part of the recording r1, and "Success" to that of r2: in seconds when each of them goes, and
// whether the part of r1 still waits in the end
const ANSWERS = [
    ["200 with a result", say(200, RESULT), { r1: [0], r2: [0] }, false],
    ["200 with a page", say(200, PAGE), { r1: [0, 90], r2: [30] }, true],
    ["400 with a result", say(400, RESULT), { r1: [0, 90], r2: [30] }, true],
    ["400 with a page", say(400, PAGE), { r1: [0, 90], r2: [30] }, true],
    ["403 with a result", say(403, RESULT), { r1: [0, 90], r2: [30] }, true],
    ["403 with a page", say(403, PAGE), { r1: [0, 90], r2: [30] }, true],
    ["413 with a result", say(413, RESULT), { r1: [0, 90], r2: [30] }, true],
    ["413 with a page", say(413, PAGE), { r1: [0, 90], r2: [30] }, true],
    ["500 with a result", say(500, RESULT), { r1: [0, 90], r2: [30] }, true],
    ["500 with a page", say(500, PAGE), { r1: [0, 90], r2: [30] }, true],
    ["nothing", (req) => req.socket.destroy(), { r1: [0, 90], r2: [30] }, true],
    ["409 with a time", say(409, JSON.stringify({ result: "said", retry_after: 80 })), { r1: [0, 80], r2: [0] }, true],
    ["409 without a time", say(409, RESULT), { r1: [0, 60], r2: [0] }, true],
    ["409 with a page", say(409, PAGE), { r1: [0, 60], r2: [0] }, true],
    ["429 with a time", say(429, JSON.stringify({ result: "said", retry_after: 80 })), { r1: [0, 80], r2: [0] }, true],
    ["429 without a time", say(429, RESULT), { r1: [0, 60], r2: [0] }, true],
    ["429 with a page", say(429, PAGE), { r1: [0, 60], r2: [0] }, true]
];
for (const [name, says, expected, waits] of ANSWERS) {
    test(`a part of a recording that is answered with ${name} ${waits ? "is kept and goes again" : "is done"}`, async(t) => {
        start({});
        const clock = ownTimers(t);
        const went = { r1: [], r2: [] };
        answer = (req, res) => {
            const rid = partsOf(received.at(-1)).find((part) => part.name === "rid").value.toString();
            went[rid].push(clock.seconds());
            (rid === "r1" ? says : say(200, RESULT))(req, res);
        };
        let underway = null;
        const outbox = createOutbox({
            clock: () => clock.now, log: () => {}, info: () => ({ app_key: "app", device_id: "ada", id_type: 1 }),
            sendFile: (path, who, fields, part, callback) => {
                let answered;
                underway = new Promise((resolve) => {
                    answered = resolve;
                });
                return Countly._internals.recording.sendFile(ADDRESS, who, fields, part, (...back) => {
                    answered();
                    callback(...back);
                });
            }
        });
        // until every request that began is answered, and no other begins then
        const settle = async() => {
            let before;
            do {
                before = underway;
                await new Promise((resolve) => setImmediate(resolve));
                await underway;
            }
            while (before !== underway);
        };
        for (const rid of ["r1", "r2"]) {
            outbox.add({ app_key: "app", device_id: "ada", id_type: 1, rid, stream: "s", seq: 0, final: true, ct0: 1, ct1: 2, meta: {}, blob: file.blob });
        }
        await settle();
        while (clock.seconds() < 90) {
            clock.pass(1000);
            await settle();
        }
        assert.deepEqual(went, expected);
        assert.equal(outbox.size(), waits ? 1 : 0);
    });
}

test("gives back the status and the answer, which is null when it is no JSON object with a result", async() => {
    start({ request_timeout_duration: 1 });
    const said = { result: "said", retry_after: 5 };
    const expected = [
        [say(200, JSON.stringify(said)), [200, said]], [say(200, "<html>Sign in</html>"), [200, null]], [say(200, "[]"), [200, null]],
        [say(409, JSON.stringify(said)), [409, said]], [say(413, "<html>Too large</html>"), [413, null]],
        [say(503, JSON.stringify(said)), [503, said]], [(req) => req.socket.destroy(), [0, null]], [() => {}, [0, null]]
    ];
    for (const [says, back] of expected) {
        answer = says;
        assert.deepEqual(await send(), back);
    }
    server.closeAllConnections();
});

const QUIET = {
    "in offline mode": { offline_mode: true, device_id: undefined },
    "while the server turned networking off": { behavior_settings: { c: { networking: false } } },
    "for a visitor who is ignored": { ignore_visitor: true },
    "before the visitor decides about the consent": { require_consent: true, enable_temp_consent_mode: true }
};
for (const [name, config] of Object.entries(QUIET)) {
    test(`sends nothing ${name}, and says so`, async() => {
        start(config);
        assert.equal(Countly._internals.recording.sendFile(ADDRESS, user, {}, file, () => assert.fail("called back")), false);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(received.length, 0);
    });
}

test("waits for the merge into its device ID to be sent, and not for that of another", async() => {
    start({});
    Countly.change_id("ada", true);
    assert.equal(Countly._internals.recording.sendFile(ADDRESS, user, {}, file, () => {}), false);
    await send({}, { device_id: "bob", t: 1 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await send();
    assert.deepEqual(received.map((request) => partsOf(request)[1].value.toString()), ["bob", "ada"]);
});
