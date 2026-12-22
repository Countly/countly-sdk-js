// How the wire recorder finds the lines of a text, and what it says of how a text is drawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linesOf, splitLines, decorationOf } from "../../modules/recording/wire.js";

const rect = (left, top, width, height = 18) => ({ left, top, right: left + width, bottom: top + height, width, height });

test("rects of one line are joined, and each line keeps its own box", () => {
    const lines = linesOf([rect(100, 10, 50), rect(150, 12, 30, 14), rect(0, 36, 200), rect(0, 62, 0)]);
    assert.deepEqual(lines, [
        { left: 100, top: 10, right: 180, bottom: 28 },
        { left: 0, top: 36, right: 200, bottom: 54 },
    ]);
});

test("a text is split where the page broke its lines", () => {
    // a page that draws ten characters a line, eighteen pixels high
    const node = { nodeValue: "The quick brown fox jumps over" };
    const range = {
        setStart(_n, at) { this.start = at; },
        setEnd(_n, at) { this.end = at; },
        getBoundingClientRect() { return { bottom: (Math.floor((this.end - 1) / 10) + 1) * 18 }; },
    };
    const lines = [rect(0, 0, 80), rect(0, 18, 80), rect(0, 36, 80)];
    assert.deepEqual(splitLines(node, lines, range), ["The quick ", "brown fox ", "jumps over"]);
});

test("a slanted, underlined or struck through text says so, and a plain one says nothing", () => {
    assert.equal(decorationOf({ fontStyle: "italic", textDecorationLine: "underline line-through" }), "italic underline line-through");
    assert.equal(decorationOf({ fontStyle: "oblique 10deg", textDecorationLine: "none" }), "italic");
    assert.equal(decorationOf({ fontStyle: "normal", textDecorationLine: "none" }), "");
});
