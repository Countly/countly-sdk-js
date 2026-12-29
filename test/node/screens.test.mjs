// The screens a project hides more of: which rule holds for an address, and for how long.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HIDES, followScreens, hiddenOn, hidesAsMuchAs, readRules, rulesOf } from "../../modules/recording/screens.js";

import { createLeftovers } from "../../modules/recording/leftovers.js";

const { screens: examples } = JSON.parse(readFileSync(new URL("../fixtures/screen-names.json", import.meta.url), "utf8"));

for (const { pattern, name, holds } of examples.filter(example => example.name.startsWith("/"))) {
    test(`"${pattern}" ${holds ? "names" : "does not name"} "${name}"`, () => {
        const [pathname, hash] = name.split("#");
        assert.equal(hiddenOn(readRules([{ v: pattern, m: "all" }]), { pathname, hash: hash ? `#${hash}` : "" }), holds ? HIDES.ALL : HIDES.NOTHING);
    });
}

test("a pattern of many * does not take long", () => {
    const started = Date.now();
    hiddenOn(readRules([{ v: "/" + "*a".repeat(120) + "b", m: "all" }]), { pathname: "/" + "a".repeat(5000), hash: "" });
    assert.ok(Date.now() - started < 200);
});

const rules = readRules([{ v: "/account/*", m: "text" }, { v: "/account/card", m: "all" }, { v: "/pin", m: "a level to come" }]);

test("what the server sends that is no rule is left out, and what is not known hides all", () => {
    assert.deepEqual(readRules([null, 5, {}, { v: "" }, { v: 7, m: "text" }, { v: "/a", m: "text", l: "random" }, { v: "/b" }]), [{ v: "/a", m: "text" }, { v: "/b", m: "all" }]);
    assert.deepEqual(readRules([{ v: "/a", m: "sensitive" }]), [{ v: "/a", m: "sensitive" }]);
    assert.deepEqual(readRules("/a"), []);
    assert.deepEqual(readRules(undefined), []);
});

test("the screens of the page's own options become the same rules, all of them", () => {
    const masked = [{ screen: "/account/*", level: "strict" }, { screen: "/help", level: "partial" }, { screen: "/", level: "sensitive" }];
    const own = rulesOf(masked, ["/pin", "#/card"], assert.fail);
    assert.deepEqual(own, [{ v: "/account/*", m: "text" }, { v: "/help", m: "partial" }, { v: "/", m: "sensitive" }, { v: "/pin", m: "all" }, { v: "#/card", m: "all" }]);
    assert.deepEqual(readRules(own), own);
    assert.deepEqual(rulesOf([], [], assert.fail), []);
    const many = Array.from({ length: 200 }, (_, i) => "/pin/" + i);
    assert.equal(rulesOf([], many, assert.fail).length, 200);
});

test("an entry of these options without a level that is known hides all of its screen", () => {
    for (const entry of [{ screen: "/pin", level: "text" }, { screen: "/pin", level: "constructor" }, { screen: "/pin", level: null }, { screen: "/pin" }, "/pin"]) {
        const told = [];
        assert.deepEqual(rulesOf([entry], [], (option) => told.push(option)), [{ v: "/pin", m: "all" }]);
        assert.deepEqual(told, ["masked_screens"]);
    }
    for (const entry of [{ screen: "/pin" }, { screen: "/pin", level: "sensitive" }]) {
        const told = [];
        assert.deepEqual(rulesOf([], [entry], (option) => told.push(option)), [{ v: "/pin", m: "all" }]);
        assert.deepEqual(told, ["blocked_screens"]);
    }
});

test("an entry of these options with the level that hides nothing more is left out", () => {
    const told = [];
    assert.deepEqual(rulesOf([{ screen: "/pin", level: "inputs" }, { screen: "/help", level: "strict" }], [], (option) => told.push(option)), [{ v: "/help", m: "text" }]);
    assert.deepEqual(told, ["masked_screens"]);
});

test("an entry of these options that names no screen is left out", () => {
    for (const entry of [null, undefined, 5, "", {}, { screen: "", level: "strict" }, { screen: 7, level: "strict" }, ["/pin"]]) {
        const told = [];
        assert.deepEqual(rulesOf([entry], [entry], (option) => told.push(option)), []);
        assert.deepEqual(told, ["masked_screens", "blocked_screens"]);
    }
});

test("the rule that hides the most holds, also for a route after the #", () => {
    assert.equal(hiddenOn(rules, { pathname: "/", hash: "" }), HIDES.NOTHING);
    assert.equal(hiddenOn(rules, { pathname: "/account/orders", hash: "" }), HIDES.TEXT);
    assert.equal(hiddenOn(rules, { pathname: "/account/card", hash: "" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/pin", hash: "" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/app", hash: "#/account/card?from=home" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/app", hash: "#account/card" }), HIDES.NOTHING);
});

test("more is hidden at once, less once the screen left behind is gone", () => {
    let now = 1000;
    let left = 1;
    const location = { pathname: "/", hash: "" };
    const screens = followScreens({ rules: () => rules, location, clock: () => now, page: { note() {}, left: () => left } });
    assert.equal(screens.now(), HIDES.NOTHING);
    location.pathname = "/pin";
    assert.equal(screens.now(), HIDES.ALL);
    location.pathname = "/";
    assert.equal(screens.now(), HIDES.ALL);
    assert.equal(screens.isSettling(), true);
    // however long the page takes
    now += 60000;
    assert.equal(screens.now(), HIDES.ALL);
    left = 0;
    assert.equal(screens.now(), HIDES.NOTHING);
    assert.equal(screens.isSettling(), false);

    location.pathname = "/pin";
    screens.now();
    location.pathname = "/";
    screens.now();
    now += 999;
    assert.equal(screens.now(), HIDES.ALL);
    now += 1;
    assert.equal(screens.now(), HIDES.NOTHING);
});

test("a screen that changed but is still there in part is hidden for a time", () => {
    let now = 1000;
    const location = { pathname: "/pin", hash: "" };
    const screens = followScreens({ rules: () => rules, location, clock: () => now, page: { note() {}, left: () => 0.5 } });
    screens.now();
    location.pathname = "/";
    screens.now();
    now += 29999;
    assert.equal(screens.now(), HIDES.ALL);
    now += 1;
    assert.equal(screens.now(), HIDES.NOTHING);
});

test("a recording kept from before a rule came hides less than it asks for", () => {
    assert.equal(hidesAsMuchAs(rules, rules), true);
    assert.equal(hidesAsMuchAs(undefined, []), true);
    assert.equal(hidesAsMuchAs(undefined, rules), false);
    assert.equal(hidesAsMuchAs([{ v: "/a", m: "all" }], [{ v: "/a", m: "text" }]), true);
    assert.equal(hidesAsMuchAs([{ v: "/a", m: "text" }], [{ v: "/a", m: "all" }]), false);
    assert.equal(hidesAsMuchAs([{ v: "/a", m: "text" }], [{ v: "/a", m: "sensitive" }]), true);
    assert.equal(hidesAsMuchAs([{ v: "/a", m: "sensitive" }], [{ v: "/a", m: "text" }]), false);
});

test("a screen is followed by what it brought: not by what all screens share", () => {
    const text = value => ({ nodeType: 3, nodeValue: value, isConnected: true, parentElement: { getClientRects: () => [1] }, nextSibling: null });
    const root = (...nodes) => {
        nodes.forEach((node, i) => {
            node.nextSibling = nodes[i + 1] || null;
        });
        return Object.assign(page, { firstChild: nodes[0] || null });
    };
    const page = { nodeType: 1, tagName: "HTML" };
    const menu = text("Menu");
    const early = text("Card");
    const pin = text("1234");
    const leftovers = createLeftovers(page);
    root(menu);
    leftovers.note(HIDES.NOTHING, 1000, -Infinity);
    assert.equal(leftovers.left(), 0);
    // drawn just before the address changed
    root(menu, early);
    leftovers.note(HIDES.NOTHING, 9900, -Infinity);
    root(menu, early, pin);
    leftovers.note(HIDES.ALL, 10000, 9000);
    assert.equal(leftovers.left(), 1);
    early.isConnected = false;
    assert.equal(leftovers.left(), 0.5);
    // an element the page uses again for another text
    pin.nodeValue = "Home";
    assert.equal(leftovers.left(), 0);
});
