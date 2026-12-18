// The hold of the traces outside the sampled share (modules/otel/traceHold.js): which traces it sends, when it decides,
// and how many spans a sent span says it stands for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SamplingDecision, SpanStatusCode, TraceFlags, createTraceState, trace, ROOT_CONTEXT } from "@opentelemetry/api";
import { MAX_HELD_SPANS, MAX_HOLD_MS, ShareSampler, TraceHold, thresholdOf } from "../../modules/otel/traceHold.js";

/**
 * An ended span as the tracer hands it on
 * @param {string} traceId - its trace
 * @param {Object} options - parent (a span context), ms (how long it took), failed, exception
 * @returns {Object} the span
 */
function span(traceId, options = {}) {
    const context = { traceId, spanId: Math.random().toString(16).slice(2, 18).padEnd(16, "1"), traceFlags: TraceFlags.NONE, traceState: options.traceState };
    return {
        name: options.name || "span",
        parentSpanContext: options.parent,
        duration: [0, (options.ms || 5) * 1e6],
        status: { code: options.failed ? SpanStatusCode.ERROR : SpanStatusCode.UNSET },
        events: options.exception ? [{ name: "exception" }] : [],
        spanContext: () => context
    };
}

/**
 * A hold with a clock the test moves
 * @returns {Object} the hold, what it sent and the clock
 */
function hold() {
    const sent = [];
    const clock = { now: 1000 };
    return { hold: new TraceHold(3000, (s) => sent.push(s), () => clock.now), sent, clock };
}

test("writes the threshold of a share as OpenTelemetry does", () => {
    assert.equal(thresholdOf(0.5), "8");
    assert.equal(thresholdOf(0.25), "c");
    assert.equal(thresholdOf(0.1), "e666666666666");
    assert.equal(thresholdOf(0.001), "ffbe76c8b4395");
});

test("records a trace outside the share, keeps one inside whole, and says what a kept span stands for", () => {
    const sampler = new ShareSampler(0.5);
    const kept = sampler.shouldSample(ROOT_CONTEXT, "ffffffffffffffffffffffffffffffff");
    assert.equal(kept.decision, SamplingDecision.RECORD_AND_SAMPLED);
    assert.equal(kept.traceState.serialize(), "ot=th:8");
    assert.equal(sampler.shouldSample(ROOT_CONTEXT, "ffffffff000000000000000000000000").decision, SamplingDecision.RECORD);
    const parent = trace.setSpanContext(ROOT_CONTEXT, { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: TraceFlags.NONE });
    assert.equal(sampler.shouldSample(parent, "0af7651916cd43dd8448eb211c80319c").decision, SamplingDecision.RECORD);
    const remote = trace.setSpanContext(ROOT_CONTEXT, { traceId: "ffffffffffffffffffffffffffffffff", spanId: "b7ad6b7169203331", traceFlags: TraceFlags.NONE, isRemote: true, traceState: createTraceState("congo=t61") });
    assert.equal(sampler.shouldSample(remote, "ffffffffffffffffffffffffffffffff").traceState.serialize(), "ot=th:8,congo=t61");
});

test("sends a trace that failed, threw or was slow once its root ends, standing for itself, and drops a fine one", () => {
    const { hold: h, sent } = hold();
    for (const [traceId, bad] of [["a", { failed: true }], ["b", { exception: true }], ["c", { ms: 3001 }], ["d", { ms: 3000 }]]) {
        const root = span(traceId);
        h.add(span(traceId, Object.assign({ parent: root.spanContext() }, bad)));
        assert.equal(sent.length, ["a", "b", "c", "d"].indexOf(traceId) * 2, "nothing goes before the root ends");
        h.add(root);
    }
    assert.deepEqual(sent.map((s) => s.spanContext().traceId), ["a", "a", "b", "b", "c", "c"]);
    sent.forEach((s) => {
        assert.equal(s.spanContext().traceState.serialize(), "ot=th:0");
        assert.equal(s.spanContext().traceFlags, TraceFlags.SAMPLED);
        assert.equal(s.name, "span", "the rest of the span is kept");
    });
});

test("follows the decision for the spans of a trace that end after its root", () => {
    const { hold: h, sent } = hold();
    const root = span("a", { failed: true });
    h.add(root);
    h.add(span("a", { parent: root.spanContext() }));
    const fine = span("b");
    h.add(fine);
    h.add(span("b", { parent: fine.spanContext(), failed: true }));
    assert.deepEqual(sent.map((s) => s.spanContext().traceId), ["a", "a"]);
});

test("decides a trace held too long as it stands, and forgets old decisions", () => {
    const { hold: h, sent, clock } = hold();
    const running = span("a");
    h.add(span("a", { parent: running.spanContext(), failed: true }));
    clock.now += MAX_HOLD_MS + 1;
    h.add(span("x"));
    assert.deepEqual(sent.map((s) => s.spanContext().traceId), ["a"]);
    clock.now += MAX_HOLD_MS + 1;
    h.add(span("y"));
    h.add(span("x", { failed: true }));
    assert.deepEqual(sent.map((s) => s.spanContext().traceId), ["a", "x"], "a new span of a forgotten trace is judged again");
});

test("holds at most MAX_HELD_SPANS spans, deciding the oldest trace first", () => {
    const { hold: h, sent, clock } = hold();
    const old = span("old");
    h.add(span("old", { parent: old.spanContext(), failed: true }));
    clock.now += 1;
    const running = span("new");
    for (let i = 0; i < MAX_HELD_SPANS; i++) {
        h.add(span("new", { parent: running.spanContext() }));
    }
    assert.deepEqual(sent.map((s) => s.spanContext().traceId), ["old"]);
});

test("judges everything held on demand, and forgets everything on clear", () => {
    const { hold: h, sent } = hold();
    const a = span("a");
    h.add(span("a", { parent: a.spanContext(), failed: true }));
    h.decideAll();
    assert.equal(sent.length, 1);
    const b = span("b");
    h.add(span("b", { parent: b.spanContext(), failed: true }));
    h.clear();
    h.decideAll();
    h.add(b);
    assert.equal(sent.length, 1);
});
