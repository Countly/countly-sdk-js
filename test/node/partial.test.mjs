// What a recording shows of texts when only their start or their end may show.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partOf, partTexts } from "../../modules/recording/partial.js";
import { BLOCK, labelFound, markAlone } from "../../modules/recording/sensitive.js";
import { HIDES, hiddenOfText } from "../../modules/recording/screens.js";

const { texts } = JSON.parse(readFileSync(new URL("../fixtures/partial-texts.json", import.meta.url), "utf8"));

for (const { text, start, end } of texts) {
    test(`"${text}"`, () => {
        assert.equal(labelFound(partOf(markAlone(text), false)), start);
        assert.equal(labelFound(partOf(markAlone(text), true)), end);
        assert.equal(partOf(markAlone(text), false).length, text.length);
    });
}

test("a name inside a text is not the start of a text of its own", () => {
    const [welcome, name, title] = ["Welcome back ", "Jane Smith", "Your account"].map(nodeValue => ({ nodeValue }));
    const shown = partTexts([welcome, name, BLOCK, title], new Map([[name, markAlone(name.nodeValue)]]), false);
    assert.deepEqual([welcome, name, title].map(node => labelFound(shown.get(node))), ["Welcom* **** ", "**** *****", "You* *******"]);
    assert.equal(shown.get({ nodeValue: "Jane Smith" }), "Jan* *****");
});

test("what the page asks to show lifts what is hidden everywhere, not what a screen hides or what is sensitive", () => {
    const partial = { maskTextPart: true };
    assert.equal(hiddenOfText(partial, HIDES.NOTHING), HIDES.PART);
    assert.equal(hiddenOfText(partial, HIDES.NOTHING, true), HIDES.SENSITIVE);
    assert.equal(hiddenOfText(partial, HIDES.TEXT, true), HIDES.TEXT);
    assert.equal(hiddenOfText({ maskAllText: true }, HIDES.PART, true), HIDES.PART);
    assert.equal(hiddenOfText({}, HIDES.NOTHING, true), HIDES.NOTHING);
});
