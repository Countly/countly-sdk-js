// Calls of the OpenTelemetry build that its TypeScript definitions must accept, as plain lines, and calls they must
// refuse, each under a line with a ts-expect-error directive. otel.test.mjs compiles this file with --strict; it never runs.
import Countly from "../../types/countly-otel";
import type { Span } from "../../types/countly-otel";

const base = { app_key: "abc", url: "https://example.invalid" };

const instance = Countly.init({ ...base, otel: { autoInstrument: { propagateTraceHeaders: true, propagateTargets: ["api.example.invalid", /^https:\/\/api/] }, resourceAttributes: { "service.name": "shop" } } });
Countly.init({ ...base, otel: true });
Countly.init({ ...base, require_consent: true });
Countly.init();
Countly.add_consent("apm");
instance?.otel.startSpan("of an instance").end();
instance?.add_event({ key: "an event" });

const span: Span = Countly.otel.startSpan("checkout", { kind: "client", attributes: { size: 3, list: ["a", 1], nested: { a: true }, when: new Date(), none: null } });
span.setAttribute("a", 1).setAttributes({ b: "c" }).setStatus("error", "text").addEvent("e", { a: 1 }, Date.now()).recordException("text").end(Date.now());
const header: string = span.traceparent();
Countly.otel.startSpan("child", { parent: span });
Countly.otel.recordMetric("clicks", 1, { type: "counter", unit: "1" });
Countly.otel.emitLog(new Error("a"), { severity: "error", span });
Countly.otel.emitLog({ a: [1, "b"] });
Countly.otel.reportTrace({ type: "network", name: "/a", stz: 1, etz: 2, apm_metrics: { response_time: 1 } });
Countly.otel.flush().then(() => Countly.otel.isActive());

// @ts-expect-error a misspelled option would be ignored
Countly.init({ ...base, otel: { samplerate: 1 } });
// @ts-expect-error a histogram is not recorded
Countly.otel.recordMetric("a", 1, { type: "histogram" });
// @ts-expect-error a function cannot be sent
Countly.otel.startSpan("a", { attributes: { fn: () => 1 } });
// @ts-expect-error there is no such severity
Countly.otel.emitLog("a", { severity: "warning" });
