// How the wire recorder finds the lines of a text, and what it says of how a text is drawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linesOf, splitLines, decorationOf, sidesOf, generatedText, isCut, markerOf, isMirrored, isCopyOf } from "../../modules/recording/wire.js";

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

test("borders are told apart only when the sides are not the same", () => {
    const sides = (widths) => Object.fromEntries(["Top", "Right", "Bottom", "Left"].flatMap((side, i) => [
        [`border${side}Width`, widths[i]], [`border${side}Style`, "solid"], [`border${side}Color`, "rgb(1, 2, 3)"],
    ]));
    assert.equal(sidesOf(sides(["1px", "1px", "1px", "1px"])), "");
    assert.equal(sidesOf(sides(["0px", "0px", "0px", "0px"])), "");
    assert.equal(sidesOf(sides(["0px", "0px", "2px", "0px"])), ";;2px solid rgb(1, 2, 3);");
});

test("a text the stylesheet adds is read without its spoken alternative, and an icon font's glyph is not a text", () => {
    assert.equal(generatedText('"[" / ""'), "[");
    assert.equal(generatedText('" | "'), " | ");
    assert.equal(generatedText('"a" "\\"b"'), 'a"b');
    for (const none of ["none", "normal", '""', "counter(item)", 'url("x.png")', '"\uF101"']) {
        assert.equal(generatedText(none), "");
    }
});

test("a text is cut when it runs past the end of its box, which is on the left where it runs right to left", () => {
    assert.equal(isCut(0, 300, 0, 100, "ltr"), true);
    assert.equal(isCut(-200, 100, 0, 100, "rtl"), true);
    assert.equal(isCut(0, 100, 0, 100, "ltr"), false);
    // scrolled past its start: not a text cut at its end
    assert.equal(isCut(-50, 300, 0, 100, "ltr"), false);
    assert.equal(isCut(0, 300, -Infinity, Infinity, "ltr"), false);
});

test("a list item is drawn with its bullet, number or letter", () => {
    assert.equal(markerOf("disc", 0), "\u2022");
    assert.equal(markerOf("decimal", 12), "12.");
    assert.deepEqual([1, 26, 27, 52].map((n) => markerOf("lower-alpha", n)), ["a.", "z.", "aa.", "az."]);
    assert.equal(markerOf("none", 1), "");
});

test("a field that holds a text and draws it clear has a copy on the page; one that shows it, is empty or is a checkbox does not", () => {
    const shown = { opacity: "1", color: "rgb(0, 0, 0)" };
    const clear = { opacity: "1", color: "rgba(0, 0, 0, 0)" };
    const input = { tagName: "INPUT", type: "text", value: "jane@example.com", getAttribute: () => null };
    assert.equal(isMirrored(input, clear), true);
    assert.equal(isMirrored(input, { opacity: "0", color: "rgb(0, 0, 0)" }), true);
    assert.equal(isMirrored(input, shown), false);
    assert.equal(isMirrored({ ...input, value: "" }, clear), false);
    // a code view's cursor area, laid over the code
    assert.equal(isMirrored({ ...input, tagName: "TEXTAREA", readOnly: true }, clear), false);
    assert.equal(isMirrored({ ...input, tagName: "TEXTAREA", getAttribute: (name) => name === "aria-readonly" ? "true" : null }, clear), false);
    assert.equal(isMirrored({ ...input, type: "checkbox" }, { opacity: "0", color: "rgb(0, 0, 0)" }), false);
});

test("a copy is a part of what was typed, or that text spaced another way, and not whatever is drawn there", () => {
    assert.equal(isCopyOf("label", "is:issue state:open label"), true);
    assert.equal(isCopyOf("4111 1111 1111", "4111111111111111"), true);
    assert.equal(isCopyOf("labels", "label"), true);
    assert.equal(isCopyOf(":", "is:issue"), true);
    assert.equal(isCopyOf("queue after its checks failed", "is:issue state:open"), false);
});
