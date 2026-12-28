// The SDK's own SHA-256, for pages without the browser's and for those going away, gives what Node's does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sha256 } from "../../modules/Sha256.js";

const expected = text => createHash("sha256").update(text).digest("hex").toUpperCase();

test("texts of every length around the block size", () => {
    for (let length = 0; length <= 200; length++) {
        const text = "x".repeat(length);
        assert.equal(sha256(text), expected(text), `length ${length}`);
    }
});

test("texts that are not ASCII, and a long one", () => {
    for (const text of ["s\u00f6n & o'neil", "\u6f22\u5b57", "\ud83d\ude00", "app_key=a%26b&seq=0".repeat(5000)]) {
        assert.equal(sha256(text), expected(text));
    }
});
