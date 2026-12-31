// The queue of recording uploads: whose each chunk is, whatever happens before it is sent, what waits for what, and what
// each answer means.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOutbox } from "../../modules/recording/outbox.js";

const DAY = 24 * 60 * 60 * 1000;

// the browser's storage, as the outbox uses it: what is in it are copies, by their id
const storage = new Map();
let isStorageOff = false;
const request = (run) => {
    const req = {};
    Promise.resolve().then(() => {
        req.result = run();
        req.onsuccess && req.onsuccess();
    });
    return req;
};
const objectStore = () => ({
    put: (job) => request(() => storage.set(job.id, structuredClone(job))),
    delete: (id) => request(() => storage.delete(id)),
    getAll: () => request(() => [...storage.values()].map((job) => structuredClone(job)))
});
const transaction = () => {
    if (isStorageOff) {
        throw new Error("no storage");
    }
    return { objectStore };
};
globalThis.indexedDB = { open: () => request(() => ({ transaction })) };

/**
 * A page with a server that answers as `answer` says: a status, for one with a "result" in JSON, or [status, answer], with
 * null for anything else, or undefined for no answer yet. Timers run when the test lets time pass.
 */
function page(t, answer = () => 200) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    storage.clear();
    const state = { now: 1_000_000, target: { app_key: "app", device_id: "ada", id_type: 0 }, isOff: false, pages: 0, sent: [], answer };
    /** Opens the page, or the next one of the visit: the one before sends no more */
    state.open = () => {
        const number = ++state.pages;
        // the SDK's function, which sends as the user it is told, and nothing while the SDK sends nothing
        const sendFile = (path, user, fields, file, callback, isLast) => {
            if (state.isOff || number !== state.pages) {
                return false;
            }
            const sent = { path, ...user, ...fields, file, isLast: !!isLast };
            state.sent.push(sent);
            const said = state.answer(sent);
            if (said === undefined) {
                state.answerLater = callback;
                return true;
            }
            const [status, body] = Array.isArray(said) ? said : [said, { result: "said" }];
            Promise.resolve().then(() => callback(status, body));
            return true;
        };
        state.outbox = createOutbox({ clock: () => state.now, log: () => {}, info: () => state.target, sendFile });
        state.outbox.restore();
    };
    state.open();
    state.settle = async() => {
        for (let i = 0; i < 50; i++) {
            await Promise.resolve();
        }
    };
    state.wait = async(ms, step = 1000) => {
        for (let left = ms; left > 0; left -= step) {
            state.now += step;
            t.mock.timers.tick(step);
            await state.settle();
        }
    };
    state.add = async(rid, seq, over) => {
        state.outbox.add({ app_key: "app", device_id: "ada", id_type: 0, rid, stream: "s", seq, final: false, ct0: state.now - 1, ct1: state.now, meta: {}, blob: new Blob(["x"]), ...over });
        await state.settle();
    };
    state.log = () => state.sent.map((q) => `${q.device_id} ${q.rid}:${q.seq}`);
    return state;
}

/** The seconds from now to each of the next `count` uploads, to the next ten, looking for two hours at most */
async function secondsToNext(p, count) {
    const times = [];
    for (let i = 0; i < count; i++) {
        const [from, before] = [p.now, p.sent.length];
        while (p.sent.length === before && p.now - from < 7_200_000) {
            await p.wait(10_000, 10_000);
        }
        times.push((p.now - from) / 1000);
    }
    return times;
}

test("a chunk is a request of the SDK, with the fields that say which one it is and its gzip file", async(t) => {
    const p = page(t);
    const blob = new Blob(["x"], { type: "application/gzip" });
    await p.add("r1", 0, { ct0: 1, ct1: 2, meta: { kind: "triggered" }, blob });
    await p.add("r1", 1, { final: true });
    assert.deepEqual(p.sent[0], {
        path: "/i/session-replays/chunk", device_id: "ada", t: 0,
        rid: "r1", stream: "s", seq: 0, final: 0, ct0: 1, ct1: 2, meta: "{\"kind\":\"triggered\"}",
        file: { field: "chunk", name: "chunk.gz", blob }, isLast: false
    });
    assert.deepEqual(Object.keys(p.sent[0]).slice(3, 10), ["rid", "stream", "seq", "final", "ct0", "ct1", "meta"]);
    assert.equal(p.sent[1].final, 1);
});

test("a chunk goes under the user it was recorded for, though another is here by then", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0);
    p.target = { ...p.target, device_id: "bob", id_type: 1 };
    p.answer = () => 200;
    await p.add("r2", 0, { device_id: "bob", id_type: 1 });
    await p.wait(91_000);
    assert.deepEqual(p.log(), ["ada r1:0", "bob r2:0", "ada r1:0"]);
    assert.deepEqual(p.sent.map((q) => q.t), [0, 1, 0], "the type of each one's ID");
    assert.equal(p.outbox.size(), 0);
});

test("what waits goes under the new ID after a merge, also what is still being compressed and after a second one", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0, { device_id: "anonymous" });
    p.outbox.merged("anonymous", { device_id: "ada", id_type: 1 });
    await p.add("r1", 1, { device_id: "anonymous" });
    p.outbox.merged("ada", { device_id: "ada@x", id_type: 1 });
    await p.add("r1", 2, { device_id: "anonymous" });
    await p.add("r2", 0, { device_id: "bob" });
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(91_000);
    assert.deepEqual(p.log(), ["bob r2:0", "ada@x r1:0", "ada@x r1:1", "ada@x r1:2"]);
    assert.deepEqual(p.sent.map((q) => q.t), [0, 1, 1, 1], "the type of the ID each goes under");
});

test("a merge is over when another user goes on with the ID before: only what was recorded until then goes under the new one", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0, { device_id: "guest" });
    p.outbox.merged("guest", { device_id: "ada", id_type: 1 });
    await p.add("r1", 1, { device_id: "guest" });
    p.outbox.inUse("guest");
    await p.add("r2", 0, { device_id: "guest" });
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(91_000);
    assert.deepEqual(p.log().sort(), ["ada r1:0", "ada r1:1", "guest r2:0"]);
});

test("a merge changes nothing for a chunk of another app of the site", async(t) => {
    const p = page(t);
    await p.add("r1", 0, { app_key: "other" });
    p.outbox.merged("ada", { device_id: "ada@x", id_type: 1 });
    p.target = { ...p.target, app_key: "other" };
    await p.wait(11_000);
    assert.deepEqual(p.log(), ["ada r1:0"]);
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
    const compressed = p.now;
    p.target = { ...p.target, device_id: "ada", id_type: 1, isTemporaryId: false };
    p.outbox.merged(undefined, { device_id: "ada", id_type: 1 });
    await p.wait(1_000);
    p.target = offline;
    await p.add("r2", 0, { device_id: undefined });
    p.target = { ...p.target, device_id: "bob", id_type: 1, isTemporaryId: false };
    p.outbox.merged(undefined, { device_id: "bob", id_type: 1 });
    // still being compressed when offline mode ended
    await p.add("r1", 1, { device_id: undefined, ct1: compressed });
    p.answer = () => 200;
    p.sent.length = 0;
    await p.wait(91_000);
    assert.deepEqual(p.log().sort(), ["ada r1:0", "ada r1:1", "bob r2:0"]);
    assert.deepEqual(p.sent.map((q) => q.t), [1, 1, 1], "the type of the ID each goes under");
});

test("a recording the server puts off waits as long as it says, whole and in order, and the others go on", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [409, { result: "said", retry_after: 60 }] : 200));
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

for (const status of [409, 429]) {
    for (const answer of [{ result: "said" }, null]) {
        test(`a recording the server puts off with ${status} and ${answer ? "no time" : "a page"} waits a minute, and the others go on`, async(t) => {
            const p = page(t, (q) => (q.rid === "r1" ? [status, answer] : 200));
            await p.add("r1", 0);
            await p.add("r2", 0);
            await p.wait(59_000);
            assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
            await p.wait(2_000);
            assert.deepEqual(p.log().slice(2), ["ada r1:0"]);
        });
    }
}

test("a recording put off again waits twice as long as the last time, or as long as the server says when that is longer, at most for an hour", async(t) => {
    for (const [asked, waits] of [
        [[60, 60, 60, 60, 60, 60, 60, 60], [60, 120, 240, 480, 960, 1920, 3600, 3600]],
        [[60, 300, 60, 60], [60, 300, 600, 1200]],
        [[7200, 60], [3600, 3600]]
    ]) {
        const p = page(t, () => [429, { result: "said", retry_after: asked.shift() }]);
        await p.add("r1", 0);
        assert.deepEqual(await secondsToNext(p, waits.length), waits);
        t.mock.timers.reset();
    }
});

test("a part that arrives ends the longer waits of its recording", async(t) => {
    const p = page(t, () => [409, { result: "said", retry_after: 60 }]);
    await p.add("r1", 0);
    await p.add("r1", 1);
    assert.deepEqual(await secondsToNext(p, 1), [60]);
    p.answer = (q) => (q.seq === 0 ? 200 : [409, { result: "said", retry_after: 60 }]);
    await p.wait(120_000);
    assert.deepEqual(p.log().slice(-2), ["ada r1:0", "ada r1:1"]);
    assert.deepEqual(await secondsToNext(p, 2), [60, 120]);
});

test("the next page keeps to the wait of a recording the server put off, and goes on from it", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [429, { result: "said", retry_after: 60 }] : 200));
    await p.add("r1", 0);
    await p.wait(20_000);
    p.open();
    await p.settle();
    await p.add("r2", 0);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
    assert.deepEqual(await secondsToNext(p, 1), [40]);
    p.open();
    assert.deepEqual(await secondsToNext(p, 2), [120, 240]);
    assert.deepEqual(p.log().slice(2), ["ada r1:0", "ada r1:0", "ada r1:0"]);
});

test("a part that arrives ends the wait of its recording on the next page too", async(t) => {
    const p = page(t, () => [429, { result: "said", retry_after: 60 }]);
    await p.add("r1", 0);
    await p.add("r1", 1);
    p.answer = (q) => (q.seq === 0 ? 200 : undefined);
    await p.wait(61_000);
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r1:0", "ada r1:1", "ada r1:1"]);
});

test("a page sends nothing before it knows what the one before left", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [429, { result: "said", retry_after: 60 }] : undefined));
    await p.add("r1", 0);
    await p.add("r2", 0);
    p.open();
    // what the closing page kept of the recordings, which comes as the next one starts
    p.outbox.add({ app_key: "app", device_id: "ada", id_type: 0, rid: "r1", stream: "s", seq: 1, final: true, ct0: 1, ct1: 2, meta: {}, blob: new Blob(["x"]) });
    p.outbox.flushOnHide();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r2:0"]);
    assert.equal(p.outbox.size(), 3);
});

test("a page without a storage sends what it records all the same", async(t) => {
    isStorageOff = true;
    t.after(() => {
        isStorageOff = false;
    });
    const p = page(t);
    await p.add("r1", 0);
    assert.deepEqual(p.log(), ["ada r1:0"]);
});

test("what was dropped while its answer was on the way does not come back", async(t) => {
    const p = page(t, () => undefined);
    await p.add("r1", 0);
    p.outbox.keepOnly(() => false);
    p.answerLater(409, { result: "said" });
    await p.settle();
    p.open();
    await p.settle();
    assert.equal(p.outbox.size(), 0);
});

const PROBLEMS = {
    "a server error": [500, null], "a server error in JSON": [503, { result: "said" }], "no answer": [0, null],
    "a login page": [200, null], "a page that refuses": [403, null], "a refusal in JSON": [403, { result: "said" }],
    "a part that is too large": [413, null], "a part that is too large, in JSON": [413, { result: "said" }], "a bad request": [400, { result: "said" }]
};
for (const [name, problem] of Object.entries(PROBLEMS)) {
    test(`after ${name} nothing is sent for 30 seconds, then twice as long each time, at most for an hour`, async(t) => {
        const p = page(t, () => problem);
        await p.add("r1", 0);
        await p.add("r2", 0);
        assert.equal(p.sent.length, 1);
        assert.deepEqual(await secondsToNext(p, 10), [30, 60, 120, 240, 480, 960, 1920, 3600, 3600, 3600]);
        assert.equal(p.sent.length, 11);
        assert.equal(p.outbox.size(), 2);
    });
}

for (const [name, problem] of Object.entries({ "a page of a firewall": [403, null], "a refusal": [403, { result: "said" }], "that it is too large": [413, null] })) {
    test(`a part that always gets ${name} does not hold back the other recordings, and is tried again`, async(t) => {
        const p = page(t, (q) => (q.rid === "r1" && q.seq === 1 ? problem : 200));
        await p.add("r1", 0);
        await p.add("r1", 1);
        for (const rid of ["r2", "r3"]) {
            await p.add(rid, 0);
            await p.add(rid, 1);
        }
        assert.deepEqual(p.log(), ["ada r1:0", "ada r1:1"]);
        await p.wait(31_000);
        assert.deepEqual(p.log().slice(2), ["ada r2:0", "ada r2:1", "ada r3:0", "ada r3:1"]);
        await p.wait(60_000);
        assert.deepEqual(p.log().slice(6), ["ada r1:1"]);
        // what is made of it later waits behind it, and all of it goes once the server takes it
        await p.add("r1", 2, { final: true });
        assert.equal(p.outbox.size(), 2);
        p.answer = () => 200;
        await p.wait(121_000);
        assert.deepEqual(p.log().slice(7), ["ada r1:1", "ada r1:2"]);
        assert.equal(p.outbox.size(), 0);
    });
}

test("a blocked recording waits longer each time while others arrive, not only as long as a pause", async(t) => {
    const triedAt = [];
    const p = page(t, (q) => {
        if (q.rid === "r1") {
            triedAt.push((p.now - 1_000_000) / 1000);
            return [403, null];
        }
        return 200;
    });
    await p.add("r1", 0);
    // a study recording that goes on for an hour, a part each ten seconds
    for (let seq = 0; seq < 360; seq++) {
        await p.wait(10_000, 10_000);
        await p.add("r2", seq);
    }
    // each time: the pause of 30 seconds, then a part of the other arrives, and from then on twice as long as the last time
    assert.deepEqual(triedAt, [0, 90, 240, 510, 1020, 2010]);
    assert.equal(p.log().filter((line) => line.startsWith("ada r2")).length, 360, "every part of the other arrives");
    assert.equal(p.outbox.size(), 1);
});

test("two blocked recordings do not take turns while others wait", async(t) => {
    const p = page(t, (q) => (["r1", "r2"].includes(q.rid) ? [403, null] : 200));
    for (const rid of ["r1", "r2", "r3", "r4"]) {
        await p.add(rid, 0);
    }
    await p.wait(100_000, 10_000);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r3:0", "ada r4:0"]);
    await p.wait(60_000, 10_000);
    assert.deepEqual(p.log().slice(4), ["ada r1:0"]);
});

test("the next page keeps to the wait of a blocked recording", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [403, null] : 200));
    await p.add("r1", 0);
    await p.add("r2", 0);
    await p.wait(31_000);
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
    assert.deepEqual(await secondsToNext(p, 1), [60]);
});

test("the next page does not begin with the recording that got no answer, as many pages do not live as long as a pause", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [0, null] : 200));
    await p.add("r1", 0);
    await p.add("r2", 0);
    await p.wait(10_000);
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
});

test("the next page goes on with the pause after an answer, and with another recording then", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [403, null] : 200));
    await p.add("r1", 0);
    await p.add("r2", 0);
    await p.wait(10_000);
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0"]);
    assert.deepEqual(await secondsToNext(p, 1), [20]);
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
});

test("many pages send a part no more often than one page, to a server that never takes it", async(t) => {
    for (const problem of [[400, { result: "said" }], [413, null], [503, null], [200, null]]) {
        const p = page(t, () => problem);
        const triedAt = [];
        p.answer = () => {
            triedAt.push((p.now - 1_000_000) / 1000);
            return problem;
        };
        await p.add("r1", 0);
        // a page a minute, for four hours
        for (let minute = 0; minute < 240; minute++) {
            await p.wait(60_000, 10_000);
            p.open();
            await p.settle();
        }
        assert.deepEqual(triedAt, [0, 30, 90, 210, 450, 930, 1890, 3810, 7410, 11010], JSON.stringify(problem));
        t.mock.timers.reset();
    }
});

test("the next page tries at once when there was no answer, as the network can be back", async(t) => {
    const p = page(t, () => [0, null]);
    await p.add("r1", 0);
    await p.wait(100_000, 10_000);
    assert.equal(p.sent.length, 3);
    p.open();
    await p.settle();
    assert.equal(p.sent.length, 4);
    assert.deepEqual(await secondsToNext(p, 2), [30, 60], "and starts with the short pause again");
});

test("a pause of the page before lasts no longer than it was, though the clock went back", async(t) => {
    const p = page(t, () => [403, null]);
    await p.add("r1", 0);
    p.now -= DAY;
    p.open();
    await p.settle();
    assert.deepEqual(await secondsToNext(p, 1), [30]);
});

test("a pause of a page of another app of the site does not hold back this one", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [400, { result: "said" }] : 200));
    await p.add("r1", 0);
    await p.add("r2", 0, { app_key: "other" });
    p.target = { app_key: "other", device_id: "ada", id_type: 0 };
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0"]);
});

test("a closing page sends the recordings first that did not fail", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [403, null] : undefined));
    await p.add("r1", 0, { blob: new Blob(["x".repeat(30 * 1024)]) });
    await p.add("r2", 0, { blob: new Blob(["x".repeat(30 * 1024)]) });
    await p.wait(31_000);
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r2:0"]);
});

test("a recording that got no answer goes in its turn again once a part of it arrived", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0);
    await p.add("r1", 1);
    p.answer = () => undefined;
    await p.wait(31_000);
    await p.add("r2", 0);
    p.answer = () => 200;
    p.answerLater(200, { result: "said" });
    await p.settle();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r1:0", "ada r1:1", "ada r2:0"]);
});

test("a recording that got no answer, and is put off by the server then, waits as long as the server says", async(t) => {
    const p = page(t, () => 503);
    await p.add("r1", 0);
    p.answer = () => [409, { result: "said", retry_after: 60 }];
    assert.deepEqual(await secondsToNext(p, 2), [30, 60]);
});

test("an answer ends the longer pauses when the part is done or put off", async(t) => {
    for (const [said, next] of [[200, 30], [409, 30], [[409, null], 30], [[429, null], 30], [400, 240], [403, 240], [[413, null], 240]]) {
        const p = page(t, () => 503);
        await p.add("r1", 0);
        assert.deepEqual(await secondsToNext(p, 2), [30, 60]);
        p.answer = () => said;
        assert.deepEqual(await secondsToNext(p, 1), [120]);
        p.answer = () => 503;
        await p.add("r2", 0);
        // (r2 goes at once after an answer that ends the pause)
        assert.deepEqual(await secondsToNext(p, 1), [next], `the next pause after ${JSON.stringify(said)}`);
        t.mock.timers.reset();
    }
});

test("a closing page tries once more what waits, for the browser to finish, but not what the server put off", async(t) => {
    const p = page(t, (q) => (q.rid === "r1" ? [409, { result: "said", retry_after: 60 }] : undefined));
    await p.add("r1", 0);
    await p.add("r2", 0);
    await p.add("r3", 0);
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r2:0", "ada r3:0"]);
    assert.deepEqual(p.sent.map((q) => q.isLast), [false, false, true, true]);
    assert.equal(p.outbox.size(), 3, "for the next page, as nothing tells a closed page of the answer");
});

test("a closing page sends nothing in a pause, but for one that just began, as a browser can end an upload when the page is left", async(t) => {
    const p = page(t, () => [0, null]);
    await p.add("r1", 0);
    await p.add("r2", 0);
    await p.wait(9_000);
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r1:0", "ada r2:0", "ada r1:0"]);
    p.sent.length = 0;
    await p.wait(2_000);
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), []);
});

test("a closing page sends nothing in a pause that just began with an answer", async(t) => {
    const p = page(t, () => [400, { result: "said" }]);
    await p.add("r1", 0);
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r1:0"]);
});

test("a closing page sends no more than 32 KB, as the tools of the site need a part of what a browser takes", async(t) => {
    const p = page(t, () => undefined);
    const sizes = [10, 15, 10, 5, 2, 1];
    for (const [i, size] of sizes.entries()) {
        await p.add("r" + i, 0, { blob: new Blob(["x".repeat(size * 1024)]) });
    }
    p.sent.length = 0;
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r0:0", "ada r1:0", "ada r3:0", "ada r4:0"]);
});

test("a part of 28 KB goes out when the page closes, and one of 33 KB waits for the next page", async(t) => {
    const p = page(t, () => undefined);
    await p.add("r1", 0, { blob: new Blob(["x".repeat(33 * 1024)]) });
    await p.add("r2", 0, { blob: new Blob(["x".repeat(28 * 1024)]) });
    p.sent.length = 0;
    p.outbox.flushOnHide();
    assert.deepEqual(p.log(), ["ada r2:0"]);
    p.answer = () => 200;
    p.open();
    await p.settle();
    assert.deepEqual(p.log(), ["ada r2:0", "ada r1:0", "ada r2:0"]);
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
    const p = page(t, () => [409, { result: "said", retry_after: 60 }]);
    await p.add("r1", 0);
    p.now += 7 * DAY;
    await p.wait(61_000);
    assert.equal(p.outbox.size(), 0);
});

const MB = 1024 * 1024;
const blobOf = (size) => new Blob([new Uint8Array(size)]);
/** The parts that are kept for the next page, oldest first */
const kept = () => [...storage.values()].sort((a, b) => a.created - b.created).map((job) => job.id);
const PUT_OFF = [409, { result: "said", retry_after: 3600 }];

test("when more than 20 MB waits the oldest parts go, whatever recording they are of", async(t) => {
    const p = page(t, () => PUT_OFF);
    for (const [rid, seq] of [["r1", 0], ["r2", 0], ["r1", 1], ["r2", 1]]) {
        p.now++;
        await p.add(rid, seq, { blob: blobOf(5 * MB) });
    }
    assert.deepEqual(kept(), ["r1:0", "r2:0", "r1:1", "r2:1"], "20 MB");
    p.now++;
    await p.add("r3", 0, { blob: blobOf(1) });
    assert.deepEqual(kept(), ["r2:0", "r1:1", "r2:1", "r3:0"], "one byte more");
    p.now++;
    await p.add("r3", 1, { blob: blobOf(11 * MB) });
    assert.deepEqual(kept(), ["r2:1", "r3:0", "r3:1"]);
    assert.equal(p.outbox.size(), 3);
});

test("a part of more than 20 MB stays when it was just made", async(t) => {
    const p = page(t, () => PUT_OFF);
    await p.add("r1", 0);
    p.now++;
    await p.add("r1", 1, { blob: blobOf(21 * MB) });
    assert.deepEqual(kept(), ["r1:1"]);
});

test("what an earlier page left counts, and goes before what this one makes", async(t) => {
    const p = page(t, () => PUT_OFF);
    for (const seq of [0, 1, 2]) {
        p.now++;
        await p.add("r1", seq, { blob: blobOf(6 * MB) });
    }
    p.open();
    p.now++;
    // made before the page knows what is there
    p.outbox.add({ app_key: "app", device_id: "ada", id_type: 0, rid: "r2", stream: "s", seq: 0, final: false, ct0: 1, ct1: 2, meta: {}, blob: blobOf(9 * MB) });
    await p.settle();
    assert.deepEqual(kept(), ["r1:2", "r2:0"]);
    assert.equal(p.outbox.size(), 2);
});

test("the part that was just made stays, though the clock went back since the others were made", async(t) => {
    const p = page(t, () => PUT_OFF);
    await p.add("r1", 0, { blob: blobOf(12 * MB) });
    p.open();
    p.now -= DAY;
    p.outbox.add({ app_key: "app", device_id: "ada", id_type: 0, rid: "r2", stream: "s", seq: 0, final: false, ct0: 1, ct1: 2, meta: {}, blob: blobOf(12 * MB) });
    await p.settle();
    assert.deepEqual(kept(), ["r2:0"]);
});

test("the next page keeps to the wait of a recording whose oldest part had to go", async(t) => {
    const p = page(t, () => PUT_OFF);
    for (const seq of [0, 1, 2]) {
        p.now++;
        await p.add("r1", seq, { blob: blobOf(8 * MB) });
    }
    assert.deepEqual(kept(), ["r1:1", "r1:2"]);
    p.open();
    await p.wait(60_000);
    assert.deepEqual(p.log(), ["ada r1:0"]);
});

test("at most 400 parts wait, however small", async(t) => {
    const p = page(t, () => PUT_OFF);
    for (let seq = 0; seq < 402; seq++) {
        p.now++;
        await p.add("r1", seq);
    }
    assert.equal(p.outbox.size(), 400);
    assert.deepEqual([kept()[0], kept().pop()], ["r1:2", "r1:401"]);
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

test("what waits while the SDK sends nothing goes once it sends again", async(t) => {
    const p = page(t);
    p.isOff = true;
    await p.add("r1", 0);
    await p.wait(30_000);
    assert.deepEqual(p.log(), []);
    p.isOff = false;
    await p.wait(11_000);
    assert.deepEqual(p.log(), ["ada r1:0"]);
});
