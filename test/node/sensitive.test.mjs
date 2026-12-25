// What hiding sensitive text finds in a page, on its own and over several elements.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOCK, hideInPath, hideSensitive, labelFound, markTexts, markTyped, readTyped } from "../../modules/recording/sensitive.js";

const { texts } = JSON.parse(readFileSync(new URL("../fixtures/sensitive-texts.json", import.meta.url), "utf8"));

/** Text nodes in one parent; "|" starts another node, "\n" another block. */
function page(line, beside = "") {
    const parent = { textContent: line.replace(/[|\n]/g, "") + beside, contains: () => true };
    return line.split(/(\n)|\|/).filter(Boolean).map(part => part === "\n" ? BLOCK : { nodeValue: part, parentNode: parent });
}

/** The page's texts as they are recorded. */
function shown(pieces, areBeside = () => false) {
    const marked = markTexts(pieces, new WeakMap(), areBeside);
    marked.forEach((text, node) => assert.equal(text.length, node.nodeValue.length));
    return pieces.map(piece => piece === BLOCK ? "\n" : labelFound(marked.get(piece) || piece.nodeValue));
}

for (const { text, shown: expected } of texts) {
    test(`"${text}"`, () => {
        assert.equal(hideSensitive(text), expected);
        assert.deepEqual(shown(page(text)), [expected]);
    });
}

test("one over several elements is hidden in all of them", () => {
    assert.deepEqual(shown(page("To |jane|@example.com| today")), ["To ", "[email]", "", " today"]);
    assert.deepEqual(shown(page("+90 (5|32) 123 |45 67")), ["[phone]", "", ""]);
    assert.deepEqual(shown(page("4111\n1111\n1111\n1111")), ["[card]", "\n", "", "\n", "", "\n", ""]);
});

test("the text beside one stays", () => {
    assert.deepEqual(shown(page("jane@example.com|Admin")), ["[email]", "Admin"]);
});

test("a card number in boxes beside each other is hidden, whatever else is around them", () => {
    assert.deepEqual(shown(page("Card\n4111\n1111\n1111\n1111"), () => true), ["Card", "\n", "[card]", "\n", "", "\n", "", "\n", ""]);
    assert.deepEqual(shown(page("Row 4111\n1111\n1111\n1111", "Visits"), () => true), ["Row 4111", "\n", "1111", "\n", "1111", "\n", "1111"]);
});

test("numbers of a table are no card: there is more around them", () => {
    assert.deepEqual(shown(page("4111\n1111\n1111\n1111", "Visits")), ["4111", "\n", "1111", "\n", "1111", "\n", "1111"]);
});

test("a text that changed is read again", () => {
    const known = new WeakMap();
    const [node] = page("Loading");
    assert.equal(markTexts([node], known).size, 0);
    node.nodeValue = "jane@example.com";
    assert.equal(labelFound(markTexts([node], known).get(node)), "[email]");
});

test("an address keeps the parts that name nobody", () => {
    assert.equal(hideInPath("/users/jane%40example.com/orders/12345"), "/users/*/orders/12345");
    assert.equal(hideInPath("/a%/b"), "/a%/b");
});

test("a long text does not take long", () => {
    const started = Date.now();
    for (const part of ["a", "1", "1 ", "a.", "0 ", "+1", "4111 ", "a@", "@a.", "AB12 ", "4111 1111 1111 1111 ", "jane@example.com "]) {
        hideSensitive(part.repeat(200000 / part.length) + " @");
    }
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});

test("a page of many texts does not take long", () => {
    for (const text of ["Customer name", "4111", "0532 123 45 67", "jane@example.com"]) {
        const pieces = page(Array.from({ length: 30000 }, () => text).join("\n"));
        const started = Date.now();
        assert.equal(markTexts(pieces, new WeakMap(), () => false).size > 0, /@|\d{3} /.test(text));
        assert.ok(Date.now() - started < 2000, `${text}: ${Date.now() - started} ms`);
    }
});

test("a copy of what is typed is hidden, whole or in parts, and no other text", () => {
    const copies = (value, hint, ...texts) => {
        const typed = [readTyped(value, hint)].filter(Boolean);
        return texts.map(text => labelFound(markTyped(text, typed)));
    };
    assert.deepEqual(copies("41111111111", "text", "Card 4111-1111-111", "1111", "Total 1111", "2026", "411111111112"), ["Card [card]", "[card]", "Total 1111", "2026", "411111111112"]);
    assert.deepEqual(copies("jane@ex", "text", "We write to jane@ex.", "Jane"), ["We write to [email].", "Jane"]);
    assert.deepEqual(copies("jan", "email", "Hello Jan!", "January"), ["Hello [email]!", "January"]);
    assert.deepEqual(copies("+90 532 123 4", "tel", "Call +90 (532) 123 4 later"), ["Call [phone] later"]);
    assert.deepEqual(copies("TR330006100519", "text", "TR33 0006 1005 19"), ["[iban]"]);
    // an amount, a date, a name
    assert.deepEqual(copies("12500", "text", "Pay 12500 TL"), ["Pay 12500 TL"]);
    assert.deepEqual(copies("Jane Doe", "text", "Hello Jane Doe"), ["Hello Jane Doe"]);
});
