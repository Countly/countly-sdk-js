// The public API of the OpenTelemetry build as text: what it has besides the SDK's own API, which
// api/countly-sdk-web.api records. api/countly-otel.api keeps the text, and otel.test.mjs fails when they differ.
import { declarationLines } from "./api-report.mjs";

/**
 * The content of api/countly-otel.api.
 * @param {string[]} functions - the public functions of the build, as publicFunctions gives them
 * @param {string} definitions - content of types/countly-otel.d.ts
 * @returns {string} file content
 */
export function otelReport(functions, definitions) {
    return [
        "// The public API the OpenTelemetry build (Countly.otel.js) adds to the SDK. CI fails when they no longer match.",
        "// npm run api:update writes it. A change here needs a CHANGELOG.md line that tells integrators what changed.",
        "",
        "// Functions of an initialized SDK",
        ...functions.filter((name) => name.startsWith("otel.")),
        "",
        "// Declarations in the TypeScript definitions",
        ...declarationLines(definitions),
        ""
    ].join("\n");
}
