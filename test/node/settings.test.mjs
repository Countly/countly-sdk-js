// Which value each setting of the recorder has: the check that the page's own options and the server's settings go through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { choose } from "../../modules/recording/settings.js";

const USUAL = {
    enabled: false, window: 40, after: 10, max_duration: 300, max_bytes: 2000000, max_per_day: 10, keyframe_interval: 8, sample_rate: 1, recorder: "wire",
    triggers: { crash: { fatal: true, nonfatal: true }, events: [], views: [] }, masking_level: "sensitive", shown_part: "start", masked_screens: [], blocked_screens: []
};
const RANGES = { window: [5, 600], after: [0, 600], max_duration: [10, 3600], max_bytes: [100000, 50000000], max_per_day: [1, 1000], sample_rate: [0, 1], keyframe_interval: [1, 3600] };
const LISTS = [[], ["a"], [{ key: "a" }]];
const NO_LISTS = [null, {}, "a", 5, true];
const NO_SWITCH = [null, 1, 0, "true", [], {}];

// for each setting, by where it is in the options: what it can be, and what not
const VALUES = {
    "enabled": [[true, false], NO_SWITCH],
    "triggers.crash.fatal": [[true, false], NO_SWITCH],
    "triggers.crash.nonfatal": [[true, false], NO_SWITCH],
    "triggers.events": [LISTS, NO_LISTS],
    "triggers.views": [LISTS, NO_LISTS],
    "masked_screens": [LISTS, NO_LISTS],
    "blocked_screens": [LISTS, NO_LISTS],
    "recorder": [["wire", "rrweb"], [null, 5, {}, ["rrweb"]]],
    "shown_part": [["start", "end"], [null, "middle", "", 5, ["end"]]],
    ...Object.fromEntries(Object.entries(RANGES).map(([name, [least, most]]) => [name, [[least, most, (least + most) / 2], [least - 0.001, most + 0.001, -1, NaN, Infinity, null, String(least), [least], true]]]))
};

/** An object with one value, at a place like "triggers.events" */
const at = (name, value) => name.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);
const valueAt = (settings, name) => name.split(".").reduce((from, key) => from[key], settings);

for (const [name, [valid, invalid]] of Object.entries(VALUES)) {
    test(`${name} takes what it can be, and ignores anything else, which it says once`, () => {
        const told = [];
        const note = (setting, result) => told.push([setting, result]);
        for (const value of valid) {
            const settings = choose(at(name, value), USUAL, note);
            assert.deepEqual(valueAt(settings, name), value);
        }
        assert.deepEqual(told, []);
        for (const value of invalid) {
            assert.deepEqual(choose(at(name, value), USUAL, note), USUAL, `${name} ${String(value)}`);
            assert.deepEqual(told.splice(0), [[name, "it is ignored" + (RANGES[name] ? `, as it can be ${RANGES[name].join(" to ")}` : "")]]);
        }
    });
}

test("a masking level that is not known hides every text", () => {
    const told = [];
    for (const value of ["inputs", "sensitive", "partial", "strict"]) {
        assert.equal(choose({ masking_level: value }, USUAL, () => told.push(value)).masking_level, value);
    }
    assert.deepEqual(told, []);
    for (const value of ["none", "Inputs", "", "a level to come", 5, null, true, {}, ["inputs"]]) {
        assert.equal(choose({ masking_level: value }, USUAL, (...what) => told.push(what)).masking_level, "strict", String(value));
        assert.deepEqual(told.splice(0), [["masking_level", "every text is hidden"]]);
    }
});

test("each value comes from the server when it is there and valid, else from the options, else it is the default", () => {
    const own = choose({ window: 20, after: 700, max_per_day: 5, triggers: { crash: { fatal: false }, events: ["own"] } }, USUAL);
    assert.deepEqual(own, { ...USUAL, window: 20, max_per_day: 5, triggers: { crash: { fatal: false, nonfatal: true }, events: ["own"], views: [] } });
    const used = choose({ window: 30, max_per_day: 0, sample_rate: 0.5, triggers: { crash: { fatal: undefined, nonfatal: false }, events: [], views: undefined } }, own);
    assert.deepEqual(used, { ...USUAL, window: 30, max_per_day: 5, sample_rate: 0.5, triggers: { crash: { fatal: false, nonfatal: false }, events: [], views: [] } });
});

test("nothing that a page writes in place of the options throws, and what is no group of settings is told of once", () => {
    for (const given of [undefined, null, {}, 5, "on", true, [], () => {}, Object.freeze({ window: undefined })]) {
        assert.deepEqual(choose(given, USUAL), USUAL, String(given));
    }
    for (const [given, name] of [[{ triggers: "crash" }, "triggers"], [{ triggers: ["a"] }, "triggers"], [{ triggers: { crash: false } }, "triggers.crash"]]) {
        const told = [];
        assert.deepEqual(choose(given, USUAL, (setting) => told.push(setting)), USUAL);
        assert.deepEqual(told, [name]);
    }
    assert.deepEqual(choose({ triggers: null }, USUAL, assert.fail), USUAL);
});
