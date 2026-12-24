// The screens a project hides more of: which rule holds for an address, and for how long.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HIDES, followScreens, hiddenOn, hidesAsMuchAs, readRules } from "../../modules/recording/screens.js";

const rules = readRules([{ v: "/account/*", m: "text" }, { v: "/account/card", m: "all" }, { v: "/pin", m: "a level to come" }]);

test("what the server sends that is no rule is left out, and what is not known hides all", () => {
    assert.deepEqual(readRules([null, 5, {}, { v: "" }, { v: 7, m: "text" }, { v: "/a", m: "text", l: "random" }, { v: "/b" }]), [{ v: "/a", m: "text" }, { v: "/b", m: "all" }]);
    assert.deepEqual(readRules([{ v: "/a", m: "sensitive" }]), [{ v: "/a", m: "sensitive" }]);
    assert.deepEqual(readRules("/a"), []);
    assert.deepEqual(readRules(undefined), []);
});

test("the rule that hides the most holds, also for a route after the #", () => {
    assert.equal(hiddenOn(rules, { pathname: "/", hash: "" }), HIDES.NOTHING);
    assert.equal(hiddenOn(rules, { pathname: "/account/orders", hash: "" }), HIDES.TEXT);
    assert.equal(hiddenOn(rules, { pathname: "/account/card", hash: "" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/pin", hash: "" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/app", hash: "#/account/card?from=home" }), HIDES.ALL);
    assert.equal(hiddenOn(rules, { pathname: "/app", hash: "#account/card" }), HIDES.NOTHING);
});

test("more is hidden at once, less a moment after the address changes", () => {
    let now = 1000;
    const location = { pathname: "/", hash: "" };
    const screens = followScreens({ rules: () => rules, location, clock: () => now });
    assert.equal(screens.now(), HIDES.NOTHING);
    location.pathname = "/pin";
    assert.equal(screens.now(), HIDES.ALL);
    location.pathname = "/";
    assert.equal(screens.now(), HIDES.ALL);
    assert.equal(screens.isSettling(), true);
    now += 999;
    assert.equal(screens.now(), HIDES.ALL);
    now += 1;
    assert.equal(screens.now(), HIDES.NOTHING);
    assert.equal(screens.isSettling(), false);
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
