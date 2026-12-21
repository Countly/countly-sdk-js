import { describe, it, expect } from 'vitest';
import { rollup } from 'rollup';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const browserEntry = resolve(dirname(fileURLToPath(import.meta.url)), '../../../src/entries/browser.js');

/**
 * Bundles a page that uses the given exports of the browser entry, the way a site's bundler treats the package
 * (`"sideEffects": false`), and lists the source files that put code into the page.
 * @param {string[]} names - exports of the browser entry the page uses
 * @returns {Promise<string[]>} paths from the repository root, such as `src/core/client.js`
 */
async function filesInPage(names) {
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
  return Object.entries(output[0].modules)
    .filter(([, module]) => module.renderedLength > 0)
    .map(([id]) => id.replace(/\\/g, '/').replace(/^.*\/src\//, 'src/'));
}

describe('the code a page gets from the browser entry', () => {
  it('leaves the widget display code out of a page without a plugin that shows widgets', async () => {
    const files = await filesInPage(['createClient', 'sessions', 'events', 'views']);
    expect(files).toContain('src/core/client.js');
    expect(files).not.toContain('src/core/widget-presentation.js');
  });

  it('adds the widget display code with each plugin that shows widgets', async () => {
    for (const plugin of ['feedback', 'starRating', 'content']) {
      expect(await filesInPage(['createClient', plugin]), plugin).toContain('src/core/widget-presentation.js');
    }
  });
});
