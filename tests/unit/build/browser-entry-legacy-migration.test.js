import { describe, it, expect } from 'vitest';
import { rollup } from 'rollup';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const browserEntry = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/entries/browser.js');
const MIGRATION = ['seedModernRequestQueueFromLegacy', 'seedModernEventBufferFromLegacy', 'clearLegacyDeviceIdKeys'];

/**
 * Bundles a page that uses the given exports of the browser entry, the way a site's bundler treats the package
 * (`"sideEffects": false`), and lists the exports of `src/legacy/legacy-migration.js` that the page carries.
 * @param {string[]} names - exports of the browser entry the page uses
 * @returns {Promise<string[]>} the names of the included exports of the migration file
 */
async function migrationCodeInPage(names) {
  const bundle = await rollup({
    input: 'page',
    treeshake: { moduleSideEffects: false },
    onwarn: () => {},
    plugins: [{
      name: 'page',
      resolveId: (id) => (id === 'page' ? id : null),
      load: (id) => (id === 'page'
        ? `import { ${names.join(', ')} } from ${JSON.stringify(browserEntry)};\nexport default [${names.join(', ')}];`
        : null),
    }],
  });
  const { output } = await bundle.generate({ format: 'es' });
  await bundle.close();
  const [, module] = Object.entries(output[0].modules).find(([id]) => id.replace(/\\/g, '/').endsWith('src/legacy/legacy-migration.js')) || [];
  return module ? module.renderedExports : [];
}

describe('the migration of the data countly-sdk-web stored', () => {
  it('is left out of a page that does not import migrateLegacyData, while the opt-out and the device ID are still read', async () => {
    const included = await migrationCodeInPage(['createClient', 'sessions', 'events']);
    expect(included.filter((name) => MIGRATION.includes(name))).toEqual([]);
    expect(included).toEqual(expect.arrayContaining(['seedModernOptOutFromLegacy', 'seedModernDeviceIdFromLegacy']));
  });

  it('comes with migrateLegacyData', async () => {
    const included = await migrationCodeInPage(['createClient', 'migrateLegacyData']);
    expect(MIGRATION.filter((name) => !included.includes(name))).toEqual([]);
  });
});
