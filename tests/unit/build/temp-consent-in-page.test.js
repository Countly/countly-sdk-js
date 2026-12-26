import { describe, it, expect } from 'vitest';
import { rollup } from 'rollup';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const browserEntry = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/entries/browser.js');

/**
 * Bundles a page that uses the given exports of the browser entry, as a site's bundler does.
 * @param {string[]} names - exports of the browser entry the page uses
 * @returns {Promise<string[]>} the files whose code the page carries
 */
async function filesInPage(names) {
  const bundle = await rollup({
    input: 'page',
    treeshake: { moduleSideEffects: false },
    onwarn: () => {},
    plugins: [{
      name: 'page',
      resolveId: (id) => (id === 'page' ? id : null),
      load: (id) => (id === 'page' ? `import { ${names.join(', ')} } from ${JSON.stringify(browserEntry)};\nexport default [${names.join(', ')}];` : null),
    }],
  });
  const { output } = await bundle.generate({ format: 'es' });
  await bundle.close();
  return Object.entries(output[0].modules).filter(([, module]) => module.renderedLength > 0).map(([id]) => id.replace(/\\/g, '/'));
}

describe('the code of the temporary consent mode', () => {
  it('is only in a page that imports it', async () => {
    const [without, withIt] = await Promise.all([
      filesInPage(['createClient', 'sessions', 'events', 'views']),
      filesInPage(['createClient', 'enableTempConsentMode']),
    ]);
    expect(without.filter((id) => id.includes('temp-consent'))).toEqual([]);
    expect(withIt.filter((id) => id.includes('temp-consent'))).toHaveLength(2);
  });
});
