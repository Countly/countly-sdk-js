// What goes wrong in the recorder stays in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guard, guardAll, onFailure } from "../../modules/recording/guard.js";

test("an error does not reach who called, and the recorder gives up after some", () => {
    const seen = [];
    onFailure((e, isLast) => seen.push([e.message, isLast]));
    const api = guardAll({ label: () => { throw new Error("broken"); }, add: (a, b) => a + b }, { label: "" });
    assert.equal(api.add(1, 2), 3);
    for (let i = 0; i < 11; i++) {
        assert.equal(api.label("Jane"), "");
    }
    assert.equal(seen.length, 11);
    assert.deepEqual(seen.map(([, isLast]) => isLast).indexOf(true), 9);
});

test("a function has one guard, so that a listener can be taken away again", () => {
    const listener = () => 1;
    assert.equal(guard(listener), guard(listener));
});
