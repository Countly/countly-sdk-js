// Builds the OpenTelemetry bundle the pages of the tests load, as a page gets it. The bundle is the released one, made
// with rollup.config.js, so the tests of a page also test the build.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BUNDLE = "dist/countly_otel_umd.js";

/**
 * The Cypress task that builds the bundle once for a run
 * @returns {Object} otelBundle, which gives the path of the bundle from the root of the repository
 */
export function bundleTasks() {
    let built = null;

    /**
     * Builds the bundle with the settings of the release
     * @returns {Promise<string>} its path
     */
    const build = async () => {
        const { rollup } = await import("rollup");
        const configs = (await import("../../rollup.config.js")).default;
        const config = configs.find((entry) => entry.input === "./Countly.otel.js");
        const output = config.output.find((entry) => entry.file === BUNDLE);
        const bundle = await rollup({ input: join(root, "Countly.otel.js"), plugins: config.plugins });
        await bundle.write(Object.assign({}, output, { file: join(root, BUNDLE) }));
        await bundle.close();
        if (!existsSync(join(root, BUNDLE))) {
            throw new Error("the OpenTelemetry bundle was not written");
        }
        return BUNDLE;
    };
    return {
        otelBundle() {
            built = built || build();
            return built;
        }
    };
}
