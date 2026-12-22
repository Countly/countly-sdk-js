// Builds the bundles the pages of the tests load, as a page gets them: the OpenTelemetry one, and the SDK without it for
// pages that have both. They are the released ones, made with rollup.config.js, so the tests of a page also test the build.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLES = { "./Countly.otel.js": "dist/countly_otel_umd.js", "./Countly.js": "dist/countly_umd.js" };

/**
 * The Cypress task that builds the bundles once for a run
 * @returns {Object} otelBundle, which gives the paths of the bundles from the root of the repository
 */
export function bundleTasks() {
    let built = null;

    /**
     * Builds a bundle with the settings of the release
     * @param {string} input - its entry in rollup.config.js
     * @returns {Promise<string>} its path
     */
    const build = async (input) => {
        const file = BUNDLES[input];
        const { rollup } = await import("rollup");
        const configs = (await import("../../rollup.config.js")).default;
        const config = configs.find((entry) => entry.input === input);
        const output = config.output.find((entry) => entry.file === file);
        const bundle = await rollup({ input: join(root, input), plugins: config.plugins });
        await bundle.write(Object.assign({}, output, { file: join(root, file) }));
        await bundle.close();
        if (!existsSync(join(root, file))) {
            throw new Error("the bundle " + file + " was not written");
        }
        return file;
    };
    return {
        otelBundle() {
            built = built || Promise.all(Object.keys(BUNDLES).map(build));
            return built;
        }
    };
}
