// The OpenTelemetry build: its functions, its TypeScript definitions (types/countly-otel.d.ts) and the record of both in
// api/countly-otel.api must agree, and nothing of it may get into the builds without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { addToJobSummary, apiDifference, differenceReport, publicFunctions } from "../../scripts/api-report.mjs";
import { otelReport } from "../../scripts/otel-report.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const typesPath = join(root, "types", "countly-otel.d.ts");
const usagePath = join(root, "test", "node", "otel-definitions-usage.ts");
const apiPath = join(root, "api", "countly-otel.api");

/**
 * The files of this repository a module loads, itself included, followed through its imports.
 * @param {string} file - the module
 * @param {Object} seen - the files found so far and the packages they import
 * @returns {Object} files and packages, as sets
 */
function loadedBy(file, seen = { files: new Set(), packages: new Set() }) {
    if (seen.files.has(file)) {
        return seen;
    }
    seen.files.add(file);
    ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles.forEach(({ fileName }) => {
        if (fileName.startsWith(".")) {
            loadedBy(join(dirname(file), fileName), seen);
        }
        else {
            seen.packages.add(fileName);
        }
    });
    return seen;
}

test("the SDK without telemetry imports no package and nothing of modules/otel", () => {
    const loaded = loadedBy(join(root, "Countly.js"));
    assert.deepEqual(Array.from(loaded.packages), []);
    assert.deepEqual(Array.from(loaded.files).map((file) => relative(root, file)).filter((file) => /otel/i.test(file)), []);
    // the same check finds both in the build that has them
    const withTelemetry = loadedBy(join(root, "Countly.otel.js"));
    assert.ok(withTelemetry.packages.has("@opentelemetry/sdk-trace"));
    assert.ok(Array.from(withTelemetry.files).some((file) => file.endsWith("otelBridge.js")));
});

test("the bundles without telemetry have nothing of OpenTelemetry in them", () => {
    const words = /opentelemetry|otel|traceparent|web-vitals|resourceSpans/i;
    for (const bundle of ["countly_esm.js", "countly_cjs.js", "countly_umd.js", "countly_loader.js"]) {
        const found = readFileSync(join(root, "dist", bundle), "utf8").split("\n").filter((line) => words.test(line));
        assert.deepEqual(found, [], bundle);
    }
    assert.match(readFileSync(join(root, "dist", "countly_otel_umd.js"), "utf8"), words);
});

test("the OpenTelemetry bundles name the licenses of the packages in them", () => {
    for (const bundle of ["countly_otel_esm.js", "countly_otel_cjs.js", "countly_otel_umd.js", "countly_otel_umd.min.js"]) {
        assert.match(readFileSync(join(root, "dist", bundle), "utf8").slice(0, 600), /The OpenTelemetry Authors.*web-vitals[^]*Apache License, Version 2\.0/, bundle);
    }
});

test("the minified OpenTelemetry bundle has only ASCII characters, so that a page in any encoding can load it", () => {
    const text = readFileSync(join(root, "dist", "countly_otel_umd.min.js"), "utf8");
    assert.deepEqual(text.match(/[^\0-\x7f]/g) || [], []);
});

test("the definitions of the OpenTelemetry build accept the calls it takes and refuse the calls it would get wrong", () => {
    const program = ts.createProgram([typesPath, usagePath], {
        noEmit: true,
        strict: true,
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
        types: []
    });
    const problems = ts.getPreEmitDiagnostics(program).map((d) => {
        const where = d.file ? relative(root, d.file.fileName) + ":" + (d.file.getLineAndCharacterOfPosition(d.start).line + 1) + " " : "";
        return where + ts.flattenDiagnosticMessageText(d.messageText, "\n");
    });
    assert.deepEqual(problems, []);
});

test("the definitions declare the functions and the options of the OpenTelemetry build", async() => {
    const { default: Countly } = await import(pathToFileURL(join(root, "Countly.otel.js")).href);
    const file = ts.createSourceFile(typesPath, readFileSync(typesPath, "utf8"), ts.ScriptTarget.Latest, true);
    const membersOf = (name) => file.statements.filter((node) => ts.isInterfaceDeclaration(node) && node.name.text === name).flatMap((node) => node.members.map((member) => member.name.getText())).sort();
    const functions = publicFunctions(Countly);
    assert.deepEqual(membersOf("Telemetry"), functions.filter((name) => name.startsWith("otel.")).map((name) => name.slice(5)));

    const { readOtelConfig } = await import(pathToFileURL(join(root, "modules", "otel", "otelConfig.js")).href);
    const unknown = [];
    // an option the build does not know is logged as one, so each declared option must pass without that
    const log = (level, message) => unknown.push(message);
    const declared = (names) => Object.fromEntries(names.map((name) => [name, undefined]));
    readOtelConfig(Object.assign(declared(membersOf("OtelConfig")), { autoInstrument: declared(membersOf("AutoInstrumentConfig")) }), log);
    assert.deepEqual(unknown, []);
    const known = readOtelConfig({ autoInstrument: true }, log);
    assert.deepEqual(Object.keys(known.instrument).sort(), membersOf("AutoInstrumentConfig"));
    assert.deepEqual(Object.keys(known).map((name) => (name === "instrument" ? "autoInstrument" : name)).sort(), membersOf("OtelConfig"));
});

test("the public API of the OpenTelemetry build is the one api/countly-otel.api records", async() => {
    const { default: Countly } = await import(pathToFileURL(join(root, "Countly.otel.js")).href);
    const current = otelReport(publicFunctions(Countly), readFileSync(typesPath, "utf8"));
    const committed = readFileSync(apiPath, "utf8").replace(/\r\n/g, "\n");
    const message = "the public API of the OpenTelemetry build changed; if that is deliberate, run npm run api:update, check the difference in api/countly-otel.api and add a CHANGELOG.md line";
    const report = differenceReport(apiDifference(committed, current));
    if (report) {
        addToJobSummary("Public API changes against api/countly-otel.api", report);
        assert.fail(message + "\n" + report);
    }
    assert.equal(current, committed, message);
});
