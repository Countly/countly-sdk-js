// The queue of recording uploads: whose each chunk is, whatever happens before it is sent, and what waits for what.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOutbox } from "../../modules/recording/outbox.js";

const DAY = 24 * 60 * 60 * 1000;

/** A page with a server that answers as `answer` says; timers run when the test lets time pass. */
function page(t, answer = () => 200) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const state = { now: 1_000_000, target: { url: "https://x", app_key: "app", device_id: "ada" }, sent: [], answer };
    t.mock.method(globalThis, "fetch", async(url) => {
        const q = Object.fromEntries(new URL(url).searchParams);
        state.sent.push(q);
        const said = state.answer(q);
        const [status, body] = Array.isArray(said) ? said : [said, {}];
        return { ok: status === 200, status, json: async() => body };
    });
    state.outbox = createOutbox({ clock: () => state.now, log: () => {}, endpoint: () => state.target });
    state.settle = async() => {
        for (let i = 0; i < 50; i++) {
            await Promise.resolve();
        }
    };
    state.wait = async(ms) => {
        for (let left = ms; left > 0; left -= 1000) {
            state.now += 1000;
            t.mock.timers.tick(1000);
            await state.settle();
        }
    };
    state.add = async(rid, seq, over) => {
        state.outbox.add({ app_key: "app", device_id: "ada", rid, stream: "s", seq, final: false, ct0: 1, ct1: 2, meta: {}, blob: new Blob(["x"]), ...over });
        await state.settle();
    };
    state.log = () => state.sent.map((q) => `${q.device_id} ${q.rid}:${q.seq}`);
    return state;
}

test("a chunk goes under the user it was recorded for, though another is here by then", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0);
    p.target = { ...p.target, device_id: "bob" };
    p.answer = () => 200;
    await p.add("r2", 0, { device_id: "bob" });
    await p.wait(61_000);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r1:0", "bob r2:0"]);
    assert.equal(p.outbox.size(), 0);
});

test("what waits goes under the new ID after a merge, also what is still being compressed and after a second one", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0, { device_id: "anonymous" });
    p.outbox.merged("anonymous", "ada");
    await p.add("r1", 1, { device_id: "anonymous" });
    p.outbox.merged("ada", "ada@x");
    await p.add("r1", 2, { device_id: "anonymous" });
    await p.add("r2", 0, { device_id: "bob" });
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(61_000);
    assert.deepEqual(p.log(), ["ada@x r1:0", "ada@x r1:1", "ada@x r1:2", "bob r2:0"]);
});

test("a chunk recorded before there was an ID waits for one", async(t) => {
    const p = page(t);
    p.target = { ...p.target, device_id: "temporary", isTemporaryId: true };
    await p.add("r1", 0, { device_id: undefined });
    await p.wait(30_000);
    assert.deepEqual(p.log(), []);
    p.target = { ...p.target, device_id: "ada", isTemporaryId: false };
    await p.wait(11_000);
    assert.deepEqual(p.log(), ["ada r1:0"]);
});

test("a chunk recorded in offline mode goes under the ID that ended it, though another user is here by then", async(t) => {
    const p = page(t, () => 503);
    const offline = { ...p.target, device_id: "temporary", isTemporaryId: true };
    p.target = offline;
    await p.add("r1", 0, { device_id: undefined });
    p.target = { ...p.target, device_id: "ada", isTemporaryId: false };
    p.outbox.merged(undefined, "ada");
    await p.add("r1", 1, { device_id: undefined });
    p.target = offline;
    await p.add("r2", 0, { device_id: undefined });
    p.target = { ...p.target, device_id: "bob", isTemporaryId: false };
    p.outbox.merged(undefined, "bob");
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(61_000);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r1:1", "bob r2:0"]);
});

test("a recording the server puts off waits as long as it says, whole and in order, and the others go on", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [409, { retry_after: 60 }] : 200));
    await p.add("r1", 0);
    await p.add("r1", 1);
    await p.add("r2", 0);
    await p.add("r3", 0);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r3:0"]);
    await p.wait(58_000);
    assert.equal(p.sent.length, 3);
    p.answer = () => 200;
    await p.wait(4_000);
    assert.deepEqual(p.log().slice(3), ["ada r1:0", "ada r1:1"]);
});

test("a recording refused for good is dropped, and only it", async(t) => {
    const p = page(t, () => [409, { retry_after: 5 }]);
    await p.add("r1", 0);
    await p.add("r1", 1);
    await p.add("r2", 0);
    p.answer = (q) => (q.rid === "r1" ? 403 : 200);
    await p.wait(7_000);
    assert.equal(p.outbox.size(), 0);
    assert.deepEqual(p.log().slice(-2), ["ada r1:0", "ada r2:0"]);
});

test("a chunk recorded for another app of the site is left to a page of that app", async(t) => {
    const p = page(t);
    await p.add("r1", 0, { app_key: "other" });
    await p.add("r2", 0);
    p.outbox.flushOnHide();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r2:0"]);
    assert.equal(p.outbox.size(), 1);
});

test("a chunk no server took for a week is dropped", async(t) => {
    const p = page(t, () => [409, { retry_after: 60 }]);
    await p.add("r1", 0);
    p.now += 7 * DAY;
    await p.wait(61_000);
    assert.equal(p.outbox.size(), 0);
});

test("what may not be sent any more is dropped, and what belongs to others stays", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0);
    await p.add("r2", 0, { device_id: "bob" });
    p.outbox.keepOnly((job) => job.device_id === "bob");
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(61_000);
    assert.deepEqual(p.log(), ["bob r2:0"]);
});

test("nothing is sent while the server turned networking off", async(t) => {
    const p = page(t);
    p.target = { ...p.target, networking: false };
    await p.add("r1", 0);
    await p.wait(30_000);
    assert.deepEqual(p.log(), []);
    p.target = { ...p.target, networking: true };
    await p.wait(30_000);
    assert.deepEqual(p.log(), ["ada r1:0"]);
});
