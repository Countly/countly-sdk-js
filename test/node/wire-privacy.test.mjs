// What the wire recorder shows of a field's value: its length, and not even that for a secret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maskedValue } from "../../modules/recording/wire.js";

test("an ordinary field shows only the length of what was typed", () => {
    assert.equal(maskedValue({ type: "text", value: "4111 1111" }), "**** ****");
    assert.equal(maskedValue({ type: "email", value: "a@b.co" }), "******");
});

test("a password shows the same placeholders whatever its length", () => {
    assert.equal(maskedValue({ type: "password", value: "pw" }), "********");
    assert.equal(maskedValue({ type: "password", value: "a much longer password 1234567890" }), "********");
});

test("a one-time code or a password field shown as text is a secret too", () => {
    assert.equal(maskedValue({ type: "text", autocomplete: "one-time-code", value: "123456" }), "********");
    assert.equal(maskedValue({ type: "text", autocomplete: "new-password", value: "x" }), "********");
    assert.equal(maskedValue({ type: "text", autocomplete: "section-pay current-password", value: "hunter2" }), "********");
    assert.equal(maskedValue({ type: "text", autocomplete: "name", value: "Ada" }), "***");
});

test("what was typed never appears in the placeholders", () => {
    for (const el of [{ type: "password", value: "hunter2" }, { type: "text", value: "hunter2" }]) {
        assert.doesNotMatch(maskedValue(el), /hunter/);
    }
});

test("a password the page shows still says nothing of its length", () => {
    const field = { type: "password", value: "hunter2secret" };
    assert.equal(maskedValue(field), "********");
    field.type = "text";
    assert.equal(maskedValue(field), "********");
    assert.equal(maskedValue({ type: "text", value: "hunter2secret" }), "*************");
});
