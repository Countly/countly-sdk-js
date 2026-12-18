
import resolve from "@rollup/plugin-node-resolve";
import babel from "@rollup/plugin-babel";
import terser from "@rollup/plugin-terser";

// what the licenses of the packages in the OpenTelemetry build ask for, also in its minified bundle
const otelBanner = `/*!
 * Countly JavaScript SDK with OpenTelemetry. License: MIT
 * Includes OpenTelemetry JavaScript, Copyright The OpenTelemetry Authors, and web-vitals, Copyright Google LLC.
 * Both are licensed under the Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0
 */`;

/**
 * An output of the OpenTelemetry build, with the same settings as the outputs of the SDK without it
 * @param {string} file - the bundle's name, without "countly_otel_"
 * @param {string} format - module format
 * @param {Array} plugins - plugins for this output
 * @returns {Object} Rollup output options
 */
const otelOutput = (file, format, plugins = []) => ({
    file: `dist/countly_otel_${file}`,
    format,
    name: "Countly",
    sourcemap: true,
    exports: format === "esm" ? "named" : "default",
    banner: otelBanner,
    plugins,
});

export default [
    {
        input: "./Countly.js",
        output: [
            {
                file: "dist/countly_esm.js",
                format: "esm",
                name: "Countly",
                sourcemap: true,
                exports: "named",
                extend: true,
                globals: { crypto: "crypto", Countly: "Countly" },
            },
            {
                file: "dist/countly_umd.js",
                format: "umd",
                name: "Countly",
                sourcemap: true,
                exports: "default",
                globals: { crypto: "crypto", Countly: "Countly" },
            },
            {
                file: "dist/countly_cjs.js",
                format: "cjs",
                name: "Countly",
                sourcemap: true,
                exports: "default",
                globals: { crypto: "crypto", Countly: "Countly" },
            },
        ],
        plugins: [
            resolve({
                preferBuiltins: true,
            }),
            babel({
                babelrc: false,
                presets: ["@babel/preset-env"],
                babelHelpers: "bundled",
                // plugins : ["istanbul"] // use for code coverage
            }),
        ],
    },
    {
        input: "./loader.js",
        external: ["countly-sdk-web"],
        output: {
            file: "dist/countly_loader.js",
            format: "esm",
            sourcemap: true,
        },
        plugins: [
            resolve({
                preferBuiltins: true,
            }),
            babel({
                babelrc: false,
                presets: ["@babel/preset-env"],
                babelHelpers: "bundled",
            }),
        ],
    },
    {
        input: "./Countly.otel.js",
        output: [
            otelOutput("esm.js", "esm"),
            otelOutput("cjs.js", "cjs"),
            otelOutput("umd.js", "umd"),
            otelOutput("umd.min.js", "umd", [terser({ format: { ascii_only: true } })]),
        ],
        plugins: [
            resolve({
                browser: true,
                preferBuiltins: false,
            }),
            babel({
                babelrc: false,
                presets: ["@babel/preset-env"],
                babelHelpers: "bundled",
            }),
        ],
    }

];