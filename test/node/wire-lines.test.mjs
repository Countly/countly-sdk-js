// How the wire recorder finds the lines of a text, and what it says of how a text is drawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linesOf, splitLines, textCutOf, shadowOf, decorationOf, sidesOf, generatedText, isCut, markerOf, isMirrored, isCopyOf, backgroundOf, inkOf, transformText, turnOf, movedOf, cutOf, pictureOf, radiusOf, backdropOf, layerOf, settle, animationsLeft, isClippedAway, shiftOf, ratioOf, drawnSize, hasPictureGround, hasPicture, insetOf, shadowCutOf, matrixOf, productOf, facesAway, angleOf, tiltOf, laidFlat, laidBack, holdLooks, KIND, FLAG } from "../../modules/recording/wire.js";
import { addressOf } from "../../modules/recording/capture.js";
import { HIDES } from "../../modules/recording/screens.js";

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
    const [first, ...others] = splitLines(node, lines, range, null, null, [1, 2]);
    assert.deepEqual([first, ...others], [undefined, "brown fox ", "jumps over"]);
});

test("of a long text only the lines that are wanted are measured, and little of it for each", () => {
    let measured = 0;
    const node = { nodeValue: "ten chars ".repeat(10000) };
    const range = {
        setStart(_n, at) { this.start = at; },
        setEnd(_n, at) { this.end = at; },
        getBoundingClientRect() {
            measured += this.end - this.start;
            return { bottom: (Math.floor((this.end - 1) / 10) + 1) * 18 };
        },
    };
    const lines = Array.from({ length: 10000 }, (_, i) => rect(0, i * 18, 80));
    const texts = splitLines(node, lines, range, null, null, [5000, 5099]);
    assert.deepEqual([texts[4999], texts[5000], texts[5099], texts.length], [undefined, "ten chars ", "ten chars ", 5100]);
    assert.ok(measured < node.nodeValue.length * 20, `${measured} characters`);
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

test("the nodes that moved are the fewest that explain the new order", () => {
    assert.deepEqual(movedOf([0, 1, 4, 9]), {});
    // the first went last
    assert.deepEqual(movedOf([1, 2, 3, 0]), { 3: true });
    // the last came first
    assert.deepEqual(movedOf([3, 0, 1, 2]), { 0: true });
});

test("a background keeps its gradients and never an address, and letters filled with a gradient keep their colour", () => {
    const style = { backgroundColor: "rgb(1, 2, 3)", backgroundImage: "none", backgroundPosition: "0% 0%", backgroundSize: "auto", backgroundRepeat: "repeat", color: "rgb(9, 9, 9)" };
    const gradient = "linear-gradient(rgb(24, 25, 27) 0px, rgba(0, 0, 0, 0))";
    assert.equal(backgroundOf(style), "rgb(1, 2, 3)");
    assert.equal(backgroundOf({ ...style, backgroundImage: gradient }), `${gradient} 0% 0% / auto repeat rgb(1, 2, 3)`);
    assert.equal(backgroundOf({ ...style, backgroundImage: `${gradient}, url("https://example.com/a.png")` }), "rgb(1, 2, 3)");
    const letters = { ...style, backgroundImage: gradient, backgroundClip: "text", webkitTextFillColor: "rgba(0, 0, 0, 0)" };
    assert.equal(backgroundOf(letters), "rgba(0, 0, 0, 0)");
    assert.equal(inkOf(letters), "rgb(24, 25, 27)");
    assert.equal(inkOf(style), "rgb(9, 9, 9)");
});

test("a text is recorded in the letters it is drawn in, in its own language", () => {
    const in_ = (lang) => ({ closest: () => lang ? { getAttribute: () => lang } : null });
    assert.equal(transformText("Widely available", "uppercase", in_("en")), "WIDELY AVAILABLE");
    assert.equal(transformText("istanbul", "uppercase", in_("tr")), "\u0130STANBUL");
    assert.equal(transformText("two words", "capitalize", in_("")), "Two Words");
    assert.equal(transformText("As is", "none", in_("en")), "As is");
    assert.equal(transformText("As is", "uppercase", in_("not a language")), "As is");
});

test("a text on its side says which way it runs", () => {
    assert.equal(turnOf({ writingMode: "vertical-rl", transform: "none" }), "90");
    assert.equal(turnOf({ writingMode: "vertical-rl", transform: "matrix(-1, 0, 0, -1, 0, 0)" }), "-90");
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "matrix(0, -1, 1, 0, 0, 0)" }), "-90");
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "matrix(0.99, 0.05, -0.05, 0.99, 0, 0)" }), "");
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "none" }), "");
});

test("a box an ancestor cuts has no border and no round corner where it is cut", () => {
    const style = { borderTopLeftRadius: "8px", borderTopRightRadius: "8px", borderBottomRightRadius: "8px", borderBottomLeftRadius: "8px 4px" };
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
        Object.assign(style, { [`border${side}Width`]: "1px", [`border${side}Style`]: "solid", [`border${side}Color`]: "red" });
    }
    const clip = { left: 0, top: 0, right: 100, bottom: 100 };
    assert.equal(cutOf({ left: 10, top: 10, right: 90, bottom: 100.3 }, clip), null);
    assert.equal(cutOf({ left: 10, top: 10, right: 90, bottom: 190 }, null), null);
    const cut = cutOf({ left: 10, top: 10, right: 90, bottom: 190 }, clip);
    assert.deepEqual(cut, { Top: false, Right: false, Bottom: true, Left: false });
    assert.equal(sidesOf(style, cut), "1px solid red;1px solid red;;1px solid red");
    assert.equal(radiusOf(style), "8px");
    assert.equal(radiusOf(style, cut), "8px 8px 0px 0px");
    assert.equal(radiusOf({ ...style, borderTopRightRadius: "0px" }), "8px 0px 8px 8px");
});

test("a see-through box says how it blurs what is behind it", () => {
    assert.equal(backdropOf({ backdropFilter: "blur(16px) saturate(2)" }), "blur(16px) saturate(2)");
    assert.equal(backdropOf({ webkitBackdropFilter: "blur(4px)" }), "blur(4px)");
    assert.equal(backdropOf({ backdropFilter: "none" }), "");
    assert.equal(backdropOf({ backdropFilter: 'url("x.svg#f")' }), "");
});

test("an element is painted out of the flow when it is placed, or layers what is in it on its own", () => {
    const flow = { position: "static", zIndex: "auto", opacity: "1", transform: "none", filter: "none", isolation: "auto", mixBlendMode: "normal", willChange: "auto" };
    assert.equal(layerOf(flow, false, true), null);
    // z-index does nothing in the flow, unless the parent is a flex or grid container
    assert.equal(layerOf({ ...flow, zIndex: "3" }, false, true), null);
    assert.deepEqual(layerOf({ ...flow, zIndex: "3" }, true, true), { z: 3, context: true });
    assert.deepEqual(layerOf({ ...flow, position: "relative" }, false, true), { z: 0, context: false });
    assert.deepEqual(layerOf({ ...flow, position: "absolute", zIndex: "-1" }, false, true), { z: -1, context: true });
    assert.deepEqual(layerOf({ ...flow, position: "fixed" }, false, true), { z: 0, context: true });
    for (const reason of [{ opacity: "0.5" }, { transform: "matrix(1, 0, 0, 1, 0, 0)" }, { isolation: "isolate" }, { willChange: "transform" }]) {
        assert.deepEqual(layerOf({ ...flow, ...reason }, false, true), { z: 0, context: true });
    }
});

test("a context paints its box, what is behind its contents, its flow, then what is over it", () => {
    const layers = [{ z: 2, nodes: ["two"] }, { z: -1, nodes: ["behind"] }, { z: 0, nodes: ["zero", "in it"] }, { z: 2, nodes: ["two, later"] }];
    assert.deepEqual(settle(["box", "text"], 1, layers), ["box", "behind", "text", "zero", "in it", "two", "two, later"]);
    assert.deepEqual(settle(["box"], 1, []), ["box"]);
});

test("an address keeps the place in the site, and no value that follows it", () => {
    const at = (hash) => addressOf({ pathname: "/shop", hash });
    assert.equal(at(""), "/shop");
    assert.equal(at("#/orders/5"), "/shop#/orders/5");
    assert.equal(at("#reviews"), "/shop#reviews");
    assert.equal(at("#access_token=abc123&expires_in=3600"), "/shop");
    assert.equal(at("#/reset?token=abc123"), "/shop#/reset");
    assert.equal(at("#%2Freset%3Ftoken%3Dabc123"), "/shop#%2Freset");
    assert.equal(at("#/reset/token=abc123/now"), "/shop#/reset");
    assert.equal(at("#home&id_token=abc123"), "/shop#home");
    assert.equal(at("#map=14/40.99/29.01"), "/shop");
});

test("while every text is masked, an address keeps no part that can name a person or a record", () => {
    const at = (pathname, hash = "") => addressOf({ pathname, hash }, HIDES.TEXT);
    assert.equal(at("/shop/checkout"), "/shop/checkout");
    assert.equal(at("/v2/step-3"), "/v2/step-3");
    assert.equal(at("/users/jane@example.com/edit"), "/users/*/edit");
    assert.equal(at("/users/jane%40example.com"), "/users/*");
    assert.equal(at("/orders/482113"), "/orders/*");
    assert.equal(at("/find/Jane%20Smith/"), "/find/*/");
    assert.equal(at("/shop", "#/orders/482113/items"), "/shop#/orders/*/items");
    assert.equal(addressOf({ pathname: "/orders/482113", hash: "" }), "/orders/482113");
});

test("a button's own picture is drawn at its size, in the middle of the button", () => {
    const rect = { left: 100, top: 10, right: 130, bottom: 40 };
    const picture = 'url("data:image/svg+xml,x")';
    assert.deepEqual(pictureOf({ backgroundImage: picture, backgroundSize: "14px" }, rect), { left: 108, top: 18, width: 14, height: 14 });
    assert.deepEqual(pictureOf({ backgroundImage: picture, backgroundSize: "auto" }, rect), { left: 106, top: 16, width: 18, height: 18 });
    assert.equal(pictureOf({ backgroundImage: "none" }, rect), null);
});

test("the animations that end are waited for, in each root, and not one that never does or is part of the page", () => {
    const run = (endTime, currentTime, more = {}) => ({ playState: "running", playbackRate: 1, currentTime, effect: { getComputedTiming: () => ({ endTime }) }, ...more });
    const root = (...animations) => ({ getAnimations: () => animations });
    assert.equal(animationsLeft([root()]), 0);
    assert.equal(animationsLeft([root(run(250, 100)), root(run(400, 50))]), 350);
    assert.equal(animationsLeft([root(run(Infinity, 100), run(60000, 0), run(500, 0, { playState: "paused" }), run(500, null, { playState: "finished" }))]), 0);
    assert.equal(animationsLeft([root(run({ value: 100 }, { value: 10 }))]), 0);
    // a browser that cannot tell
    assert.equal(animationsLeft([{}]), 0);
});

test("what is clipped to nothing is hidden, and what is clipped in part is not", () => {
    const placed = { position: "absolute", clip: "auto", clipPath: "none" };
    assert.equal(isClippedAway(placed), false);
    assert.equal(isClippedAway({ ...placed, clip: "rect(1px, 1px, 1px, 1px)" }), true);
    assert.equal(isClippedAway({ ...placed, clip: "rect(0px, 0px, 0px, 0px)" }), true);
    assert.equal(isClippedAway({ ...placed, clip: "rect(0px, 50px, 20px, 0px)" }), false);
    // clip does nothing in the flow
    assert.equal(isClippedAway({ ...placed, position: "static", clip: "rect(0px, 0px, 0px, 0px)" }), false);
    assert.equal(isClippedAway({ ...placed, position: "static", clipPath: "inset(50%)" }), true);
    assert.equal(isClippedAway({ ...placed, clipPath: "inset(10%)" }), false);
});

test("a transform that only moves a box says how far", () => {
    assert.deepEqual(shiftOf("none"), { x: 0, y: 0 });
    assert.deepEqual(shiftOf("matrix(1, 0, 0, 1, -720, 0)"), { x: -720, y: 0 });
    assert.equal(shiftOf("matrix(0.5, 0, 0, 0.5, 0, 0)"), null);
});

test("what is scaled or zoomed says how much, with what is in it, and what is only turned does not", () => {
    const plain = { transform: "none", scale: "none", zoom: "1" };
    const el = { offsetHeight: 100 };
    assert.equal(ratioOf(el, plain, { height: 100 }, 1), 1);
    assert.equal(ratioOf(el, plain, { height: 60 }, 0.6), 0.6);
    assert.equal(ratioOf(el, { ...plain, transform: "matrix(0.5, 0, 0, 0.5, 0, 0)" }, { height: 50 }, 1), 0.5);
    assert.equal(ratioOf(el, { ...plain, zoom: "0.6" }, { height: 60 }, 1), 0.6);
    assert.equal(ratioOf(el, { ...plain, transform: "matrix(0, 1, -1, 0, 0, 0)" }, { height: 300 }, 1), 1);
    assert.equal(ratioOf({}, { ...plain, zoom: "0.6" }, { height: 60 }, 1), 1);
    assert.equal(drawnSize("22px", 0.5), "11px");
    assert.equal(drawnSize("8px 0px", 1.5), "12px 0px");
    assert.equal(drawnSize("normal", 0.5), "normal");
});

test("a picture that fills a box is its contents' ground, and a small one in it is not", () => {
    const picture = { backgroundImage: 'url("https://example.com/a.jpg")' };
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "cover" }), true);
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "100% 100%" }), true);
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "16px" }), false);
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "auto" }), false);
    const page = { width: 1440, height: 9000 };
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "1870px" }, page), true);
    assert.equal(hasPictureGround({ ...picture, backgroundSize: "300px" }, page), false);
    assert.equal(hasPictureGround({ backgroundImage: "none", backgroundSize: "cover" }), false);
});

test("a picture in its own size is a ground by where it is, and an icon beside a text is not", () => {
    globalThis.window = { innerWidth: 1440, innerHeight: 900 };
    const own = (more, width = 540, height = 455) => hasPictureGround({
        backgroundImage: 'url("https://example.com/a.png")', backgroundSize: "auto", backgroundRepeat: "no-repeat", backgroundPosition: "0% 0%",
        backgroundColor: "rgba(0, 0, 0, 0)", paddingLeft: "0px", paddingRight: "0px", paddingTop: "0px", paddingBottom: "0px", ...more,
    }, { width, height });
    try {
        assert.equal(own({}), true, "a card");
        assert.equal(own({ paddingLeft: "30px", paddingRight: "30px", paddingTop: "30px", paddingBottom: "30px" }), true, "a card with room all around");
        assert.equal(own({ backgroundPosition: "50% 50%", paddingLeft: "80px" }, 1440, 500), true, "a picture in the middle of a strip");
        assert.equal(own({ backgroundRepeat: "round" }, 252, 181), true, "repeated over a small card");
        assert.equal(own({ paddingLeft: "60px" }), false, "an icon with room for the text beside it");
        assert.equal(own({}, 300, 40), false, "a bullet");
        assert.equal(own({ backgroundPosition: "100% 100%" }), false, "a drawing in a corner");
        assert.equal(own({ backgroundRepeat: "repeat" }, 1440, 4000), false, "a texture under the page");
        assert.equal(own({ backgroundColor: "rgb(255, 255, 255)" }), false, "over a colour");
    }
    finally {
        delete globalThis.window;
    }
});

test("an address left empty is no picture", () => {
    assert.equal(hasPicture('url("")'), false);
    assert.equal(hasPicture("url()"), false);
    assert.equal(hasPicture('url("https://example.com/a.png")'), true);
    assert.equal(hasPicture('url(""), url("data:image/png;base64,x")'), true);
});

test("an inset clip path leaves what it says, past the box where it is negative", () => {
    const rect = { left: 100, top: 10, right: 300, bottom: 110 };
    assert.deepEqual(insetOf("inset(0px 10px 0px 50px)", rect, 1), { left: 150, top: 10, right: 290, bottom: 110 });
    assert.deepEqual(insetOf("inset(0px -1440px)", rect, 1), { left: -1340, top: 10, right: 1740, bottom: 110 });
    assert.deepEqual(insetOf("inset(10% round 8px)", rect, 1), { left: 120, top: 20, right: 280, bottom: 100 });
    assert.equal(insetOf("circle(50%)", rect, 1), null);
    assert.equal(insetOf("none", rect, 1), null);
});

test("a shadow says where it is cut only when it is", () => {
    const rect = { left: 120, top: 500, right: 1320, bottom: 700 };
    const wide = "rgb(249, 250, 251) 0px 0px 0px 1440px";
    assert.equal(shadowCutOf(wide, rect, { left: -1320, top: 500, right: 2760, bottom: 700 }), "0 -1440 0 -1440");
    assert.equal(shadowCutOf(wide, rect, null), "0 -1440 0 -1440", "a full strip, also where nothing says so");
    assert.equal(shadowCutOf("rgba(0, 0, 0, 0.2) 0px 2px 6px 0px", rect, { left: 0, top: 400, right: 1440, bottom: 900 }), "");
    assert.equal(shadowCutOf("rgba(0, 0, 0, 0.2) 0px 10px 20px 0px", rect, { left: 0, top: 400, right: 1440, bottom: 705 }), "-10 -20 -5 -20");
    assert.equal(shadowCutOf("rgb(0, 0, 0) 0px 0px 0px 900px inset", rect, rect), "");
});

test("a box shows its back when it, or what it is in, is turned past its edge, and not when it is mirrored", () => {
    const away = (...transforms) => facesAway(transforms.map(matrixOf).reduce(productOf));
    assert.equal(away("none"), false);
    assert.equal(away("matrix(-1, 0, 0, 1, 0, 0)"), false);
    const half = "matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)";
    assert.equal(away(half), true);
    assert.equal(away(half, half), false);
    assert.equal(away(half, "none"), true);
    assert.equal(away("matrix3d(1, 0, 0, 0, 0, -0.5, 0.866025, 0, 0, -0.866025, -0.5, 0, 0, -21.6506, -12.5, 1)"), true);
    assert.equal(away("matrix3d(1, 0, 0, 0, 0, 0.5, 0.866025, 0, 0, -0.866025, 0.5, 0, 0, 0, 0, 1)"), false);
});

test("a text says where it is cut, and nothing when all of it shows", () => {
    const box = { left: 100, top: 10, right: 400, bottom: 30 };
    assert.equal(textCutOf(box, null), "");
    assert.equal(textCutOf(box, { left: 0, top: 0, right: 500, bottom: 100 }), "");
    assert.equal(textCutOf(box, { left: 150, top: 0, right: 300, bottom: 100 }), "0 100 0 50");
    assert.equal(textCutOf(box, { left: 99, top: 12, right: 400, bottom: Infinity }), "", "a line is a little higher than its letters");
});

test("a ring around a box is a shadow without a blur, over the box's own", () => {
    const plain = { outlineStyle: "none", outlineWidth: "3px", outlineColor: "rgb(1, 2, 3)", outlineOffset: "0px", boxShadow: "none" };
    assert.equal(shadowOf(plain), "none");
    assert.equal(shadowOf({ ...plain, outlineStyle: "solid", outlineOffset: "2px" }), "rgb(1, 2, 3) 0px 0px 0px 3px");
    assert.equal(shadowOf({ ...plain, outlineStyle: "solid", outlineWidth: "1px", outlineOffset: "-2px", backgroundColor: "rgb(255, 255, 255)" }), "rgb(255, 255, 255) 0px 0px 0px 1px inset, rgb(1, 2, 3) 0px 0px 0px 2px inset");
    assert.equal(shadowOf({ ...plain, outlineStyle: "solid", outlineOffset: "-3px", boxShadow: "rgb(0, 0, 0) 0px 1px 2px 0px" }), "rgb(1, 2, 3) 0px 0px 0px 3px inset, rgb(0, 0, 0) 0px 1px 2px 0px");
    assert.equal(shadowOf({ ...plain, outlineStyle: "solid", outlineColor: "rgba(0, 0, 0, 0)" }), "none");
});

test("layers of a background with nothing in them are left out", () => {
    const style = { backgroundImage: "linear-gradient(rgb(0, 0, 0), rgb(9, 9, 9)), none", backgroundPosition: "0% 0%, 0% 0%", backgroundSize: "auto, auto", backgroundRepeat: "repeat, repeat", backgroundColor: "rgb(0, 0, 0)" };
    assert.equal(backgroundOf(style), "linear-gradient(rgb(0, 0, 0), rgb(9, 9, 9)) 0% 0% / auto repeat rgb(0, 0, 0)");
});

test("each gradient of a background keeps its place and size: a line under a link is one a pixel high", () => {
    const line = "linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))";
    const style = { backgroundImage: `${line}, ${line}`, backgroundPosition: "0px 100%, 100% 100%", backgroundSize: "51% 1px, 50% 1px", backgroundRepeat: "no-repeat", backgroundColor: "rgba(0, 0, 0, 0)" };
    assert.equal(backgroundOf(style), `${line} 0px 100% / 51% 1px no-repeat, ${line} 100% 100% / 50% 1px no-repeat`);
});

test("a clip path of corners leaves the box around them", () => {
    const rect = { left: 10, top: 0, right: 110, bottom: 50 };
    assert.deepEqual(insetOf("polygon(0px 0px, 100% 0px, 100% 200%, 0px 200%)", rect, 1), { left: 10, top: 0, right: 110, bottom: 100 });
});

test("a text is on its side when what it is in is", () => {
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "none" }, -90), "-90");
    assert.equal(turnOf({ writingMode: "vertical-rl", transform: "none" }, 180), "-90");
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "none", rotate: "90deg" }), "90");
    assert.equal(turnOf({ writingMode: "horizontal-tb", transform: "matrix(0, 1, -1, 0, 0, 0)" }, -90), "");
});

test("a full colour shadow as wide as a page is a strip as high as its box", () => {
    const rect = { left: 45, top: 0, right: 1395, bottom: 80 };
    assert.equal(shadowCutOf("rgb(13, 71, 92) 0px 0px 0px 1440px", rect, null), "0 -1440 0 -1440");
    assert.equal(shadowCutOf("rgba(0, 0, 0, 0.5) 0px 0px 0px 9999px", rect, null), "", "a veil around a hint");
    assert.equal(shadowCutOf("rgb(0, 0, 0) 0px 0px 0px 3px", rect, null), "", "a ring");
});

test("letters an effect runs over are in the colour it leaves them", () => {
    const clip = { backgroundClip: "text", webkitTextFillColor: "rgba(0, 0, 0, 0)", backgroundColor: "rgba(0, 0, 0, 0)" };
    assert.equal(inkOf({ ...clip, backgroundImage: "linear-gradient(rgba(0, 0, 0, 0) 0px, rgb(126, 100, 251) 30%, rgb(13, 13, 13) 60%)" }), "rgb(13, 13, 13)");
    assert.equal(inkOf({ ...clip, backgroundImage: "linear-gradient(rgb(1, 2, 3), rgb(4, 5, 6))" }), "rgb(1, 2, 3)");
});

test("a large first letter is a line of its own", () => {
    assert.equal(linesOf([rect(0, 0, 40, 60), rect(44, 0, 200), rect(44, 20, 200)]).length, 3);
});

test("a tilt is the angle that is left when no right angle draws the box", () => {
    assert.deepEqual([-4, 0.61, 0.2, 90, 270.3, 356, -180, 135].map(tiltOf), [-4, 0.61, 0, 0, 0, -4, 0, 135]);
});

test("a box is turned by its matrix or its own rotate, and a slanted one is not", () => {
    assert.equal(Math.round(angleOf({ transform: "matrix(0.997564, -0.0697565, 0.0697565, 0.997564, 0, 0)" })), -4);
    assert.equal(angleOf({ transform: "none", rotate: "-2.73deg" }), -2.73);
    assert.equal(angleOf({ transform: "matrix(1, 0.05, 0, 1, 0, 0)" }), 0);
});

test("a tilted box is found from the rect around it, and put back where it was", () => {
    const aroundBox = (x, y, w, h, tilt) => {
        const [c, s] = [Math.abs(Math.cos(tilt * Math.PI / 180)), Math.abs(Math.sin(tilt * Math.PI / 180))];
        const [wide, high] = [w * c + h * s, w * s + h * c];
        return rect(x - wide / 2, y - high / 2, wide, high);
    };
    [-4, 12, 45, 80, 170].forEach((tilt) => {
        const back = laidBack(laidFlat(aroundBox(500, 300, 200, 20, tilt), tilt, 20), tilt);
        assert.deepEqual([back.left, back.top, back.width, back.height].map(Math.round), [400, 290, 200, 20], "at " + tilt);
    });
    // two lines whose rects lie over each other are two lines laid flat
    const lines = [aroundBox(500, 300, 450, 20, -4), aroundBox(502, 322, 450, 20, -4)];
    assert.equal(linesOf(lines).length, 1);
    assert.equal(linesOf(lines.map((r) => laidFlat(r, -4, 20))).length, 2);
});

/** A masked key as the recorder keeps it: 60 by 40, with one "*" */
const key = (changes = {}, style = {}) => {
    const look = ["rgb(240, 240, 240)", "rgb(0, 0, 0)", "", "8px", "16px", "400", "Arial", "center", "1", "", "20px", ""];
    Object.keys(style).forEach((at) => {
        while (look.length <= at) {
            look.push("");
        }
        look[at] = style[at];
    });
    const node = [7, 1, KIND.BUTTON, 100, 200, 60, 40, look, "*", FLAG.MASKED];
    Object.keys(changes).forEach((at) => {
        node[at] = changes[at];
    });
    return node;
};
const held = (was, now, hidden = [7]) => {
    const scene = new Map((Array.isArray(now[0]) ? now : [now]).map((node) => [node[0], node]));
    holdLooks(scene, new Set(hidden), new Map(was.map((node) => [node[0], node])));
    return scene;
};

test("a hidden key keeps its look while it is pressed", () => {
    const pressed = key({ 3: 103, 4: 202, 5: 54, 6: 36, 9: FLAG.MASKED | FLAG.PICTURE }, { 0: "rgb(0, 0, 255)", 1: "rgb(255, 255, 255)", 2: "2px solid rgb(0, 0, 0)", 8: "0.2", 9: "rgb(0, 0, 0) 0px 0px 4px 0px", 18: "4" });
    assert.deepEqual(held([key()], pressed).get(7), key());
    assert.deepEqual(held([key()], pressed, []).get(7), pressed, "one that is not hidden");
    assert.deepEqual(held([key({}, { 19: "-4" })], key({}, { 0: "rgb(0, 0, 255)", 19: "-4" })).get(7), key({}, { 19: "-4" }), "one in a tilted box");
});

test("what is hidden still follows the page: its text, its place, a fade in and what cuts it", () => {
    assert.deepEqual(held([key()], key({ 5: 90, 8: "****" })).get(7), key({ 5: 90, 8: "****" }));
    assert.deepEqual(held([key()], key({ 4: 260 })).get(7), key({ 4: 260 }));
    assert.deepEqual(held([key({}, { 8: "0.3" })], key()).get(7), key());
    assert.deepEqual(held([key()], key({}, { 17: "0 0 8 0" })).get(7), key({}, { 17: "0 0 8 0" }));
    assert.deepEqual(held([key({}, { 17: "0 0 8 0" })], key()).get(7), key());
    assert.deepEqual(held([key()], key({ 2: KIND.BLOCKED, 8: null })).get(7), key({ 2: KIND.BLOCKED, 8: null }));
});

test("a box that comes up in a hidden button is not recorded, other new content is", () => {
    const ripple = key({ 0: 8, 1: 7, 2: KIND.SURFACE, 8: null, 9: 0 });
    assert.equal(held([key()], [key(), ripple], [7, 8]).has(8), false);
    assert.equal(held([], [key(), ripple], [7, 8]).has(8), true, "there from the start");
    assert.equal(held([key()], [key(), key({ 0: 8, 1: 7, 2: KIND.TEXT })], [7, 8]).has(8), false, "its letter drawn large");
    assert.equal(held([key()], [key(), key({ 0: 8, 1: 7, 2: KIND.TEXT, 8: "****" })], [7, 8]).has(8), true, "a text");
    assert.equal(held([key()], [key(), ripple], []).has(8), true, "a button that is not hidden");
});

test("a copy of a field's text is one also with something sensitive found in it", () => {
    assert.equal(isCopyOf("mail \uFDD0\uFDDF\uFDDF about it", "mail a@b.co about it"), true);
    assert.equal(isCopyOf("\uFDD0\uFDDF\uFDDF", "a@b.co"), true);
    assert.equal(isCopyOf("call \uFDD0\uFDDF\uFDDF", "mail a@b.co about it"), false);
});

test("a key that has no box until it is pressed, or is made again, does not tell it", () => {
    const label = key({ 0: 9, 1: 1, 2: KIND.TEXT, 3: 120, 4: 210, 5: 12, 6: 18 });
    // its box comes up around the letter that was there
    const box = key({ 2: KIND.SURFACE, 8: null, 9: 0 });
    const scene = held([label], [box, key({ 0: 9, 1: 7, 2: KIND.TEXT, 3: 120, 4: 210, 5: 12, 6: 18 })], [7, 9]);
    assert.deepEqual([...scene.values()], [label]);
    // a row's highlight, but not a new screen
    assert.equal(held([label], [label, key({ 2: KIND.SURFACE, 3: 0, 5: 390, 8: null })], [7, 9]).has(7), false);
    assert.equal(held([label], [label, key({ 2: KIND.SURFACE, 3: 0, 4: 0, 5: 390, 6: 800, 8: null })], [7, 9]).has(7), true);

    const again = new Map([[9, label], [20, key({ 0: 20, 3: 102 }, { 0: "rgb(0, 0, 255)" })]]);
    holdLooks(again, new Set([9, 20]), new Map([[7, key()], [9, label]]), new Set([7, 9]));
    assert.deepEqual([...again.values()], [label, key()]);
});
