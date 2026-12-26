import esbuild  from 'rollup-plugin-esbuild';
import babel    from '@rollup/plugin-babel';
import replace  from '@rollup/plugin-replace';
import terser   from '@rollup/plugin-terser';
import resolve  from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import { readFileSync, existsSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));

// Bare-specifier imports that must NOT be bundled (Node built-ins, peer-style
// helpers like vitest used by src/testing/freeze-time.js, etc.). UMD/IE11
// bundles for the legacy entry intentionally inline everything, so they do
// not consult this list.
const externals = (id) => {
  if (id.startsWith('node:')) return true;
  if (id === 'vitest' || id.startsWith('vitest/')) return true;
  return false;
};

const versionInject = () => replace({
  preventAssignment: true,
  delimiters: ['', ''],
  values: {
    // The source quotes the placeholders ('__SDK_VERSION__') so the
    // un-replaced source stays valid JS for vitest. Inject the RAW value here
    // — the source's quotes supply the string delimiters. Using
    // JSON.stringify() would double-quote (yielding sdkVersion: '"26.6.0"',
    // a malformed wire value).
    '__SDK_VERSION__': pkg.version,
    '__SDK_NAME__':    'countly-sdk-javascript',
  },
});

/**
 * Keeps the helpers that Babel adds free of two functions that old libraries
 * on a site replace, such as MooTools and Prototype.js. Their
 * Function.prototype.bind loses the arguments given with it, after which an
 * async function never ends and freezes the page, and their Array.from does
 * not read a Set or a Map, so a spread of one comes out wrong.
 * scripts/legacy-bundle-check.mjs refuses a bundle that still has them.
 */
const oldLibrarySafeHelpers = () => ({
  name: 'old-library-safe-helpers',
  transform(code, id) {
    if (!id.includes('rollupPluginBabelHelpers')) return null;
    const safe = code
      .replace(/\b(\w+)\.bind\(\w+, (\d+)\)/g, 'function (value) { return $1($2, value); }')
      .replace(/\bArray\.from\(/g, 'listOfIterable(');
    return {
      code: `${safe}
function listOfIterable(iterable) {
  var list = [];
  var iterator = iterable[Symbol.iterator]();
  for (var step = iterator.next(); !step.done; step = iterator.next()) list.push(step.value);
  return list;
}`,
      map: null,
    };
  },
});

const modern = (input, outDir, formats = ['esm', 'cjs']) => formats.map(fmt => ({
  input,
  external: externals,
  output: {
    // CJS MUST end in a real `.cjs` (not `.cjs.js`): under package.json
    // `"type":"module"` Node parses every `.js` as ESM, so a `.cjs.js` CJS
    // bundle crashes on load (require/exports is not defined). The `.cjs`
    // extension forces CommonJS parsing regardless of the package type.
    file: `${outDir}/index.${fmt === 'esm' ? 'esm.js' : 'cjs'}`,
    format: fmt === 'esm' ? 'es' : 'cjs',
    sourcemap: 'hidden',
  },
  plugins: [versionInject(), resolve({ preferBuiltins: true }), esbuild({ target: 'es2020', minify: false })],
}));

// Browser floor of the script-tag bundles: the oldest browsers in which
// countly-sdk-web 26.8.1 works, as that needs `globalThis`. Babel turns newer
// syntax into what they read, and the bundle assumes their APIs without
// polyfills. The IE11 bundle below is the polyfilled variant for anything
// older. scripts/legacy-bundle-check.mjs enforces the floor on every build.
const LEGACY_UMD_TARGETS = ['chrome 71', 'firefox 65', 'safari 12.1', 'edge 79', 'ios 12.2'];
const legacyUmd = (input, outFile, { minify = false } = {}) => ({
  input,
  output: { file: outFile, format: 'umd', name: 'Countly', sourcemap: 'hidden', inlineDynamicImports: true },
  plugins: [
    versionInject(), resolve(),
    oldLibrarySafeHelpers(),
    babel({
      babelHelpers: 'bundled',
      babelrc: false,
      configFile: false,
      // a?.b and a ?? b become a test for `== null`, which differs for document.all only
      assumptions: { noDocumentAll: true },
      presets: [['@babel/preset-env', { targets: LEGACY_UMD_TARGETS, useBuiltIns: false, bugfixes: true }]],
    }),
    ...(minify ? [terser({ ecma: 2018, compress: { passes: 2 } })] : []),
  ],
});

const ie11 = (input, outFile) => ({
  input,
  output: { file: outFile, format: 'umd', name: 'Countly', sourcemap: 'hidden', inlineDynamicImports: true },
  plugins: [
    versionInject(), resolve(),
    // core-js is authored in CommonJS; commonjs() must inline it, else the
    // babel-injected `require('core-js/modules/...')` polyfill imports leak as
    // unresolved bare requires into the UMD bundle. Runs before babel so the
    // injected imports are bundled.
    commonjs(),
    // useBuiltIns:'usage' + corejs injects the runtime polyfills IE11 needs
    // (Promise, Symbol, Set, Map, Object.assign, globalThis, ...). Without it
    // preset-env only down-LEVELS syntax and the bundle throws ReferenceError
    // on load in IE11 — defeating the entire purpose of this build. NOTE:
    // core-js does NOT polyfill fetch; a true IE11 deployment must also supply
    // a fetch polyfill (the transport is fetch-based).
    babel({
      babelHelpers: 'bundled',
      presets: [['@babel/preset-env', { targets: 'ie 11', useBuiltIns: 'usage', corejs: '3.36' }]],
    }),
    oldLibrarySafeHelpers(),
    terser({ ecma: 5 }),
  ],
});

// Every plugin advertised via the package.json `./plugins/*` exports glob MUST
// have a JS bundle emitted here — otherwise tsc resolves its (always-emitted)
// .d.ts while `import`/`require` 404s at runtime. Keep this list in sync with
// the exports glob and tsconfig.types include.
const plugins = [
  'sessions','events','views','users','crashes','remote-config','ab-testing','apm','feedback',
  'star-rating','attribution','utm','location','bulk','metrics','test-utils',
];
const browserPlugins = ['clicks','scrolls','forms','spa-views','content','heatmap','links','orientation','connection-test','web-push'];

// Only emit the legacy / IE11 bundles when the legacy entry exists.
const LEGACY_ENTRY = 'src/legacy/index.js';
const legacyConfigs = existsSync(LEGACY_ENTRY)
  ? [
      legacyUmd(LEGACY_ENTRY, 'dist/legacy/index.umd.js'),
      legacyUmd(LEGACY_ENTRY, 'dist/legacy/index.umd.min.js', { minify: true }),
      ...modern(LEGACY_ENTRY, 'dist/legacy'),
      // The loader loads the SDK itself by its package name when init is
      // called, so the legacy entry stays out of this bundle.
      ...modern('src/legacy/loader.js', 'dist/legacy').map(c => ({
        ...c,
        external: (id) => id === 'countly-sdk-javascript/legacy' || externals(id),
        output: { ...c.output, file: c.output.file.replace('index', 'loader') },
      })),
      // Emit as `.cjs` so Node treats it as CommonJS even under the
      // package's `"type": "module"`. esbuild would otherwise warn that the
      // UMD's `module.exports = ...` is treated as a global assignment.
      // Uses the IE11-specific entry (polyfills-first: whatwg-fetch + core-js)
      // rather than the raw legacy entry, so only this bundle carries them.
      ie11('src/entries/legacy-ie11.js', 'dist/legacy-ie11/index.umd.min.cjs'),
    ]
  : [];

export default [
  ...modern('src/entries/browser.js', 'dist/entries').map(c => ({ ...c, output: { ...c.output, file: c.output.file.replace('index', 'browser') } })),
  ...modern('src/entries/edge.js',    'dist/entries').map(c => ({ ...c, output: { ...c.output, file: c.output.file.replace('index', 'edge') } })),

  ...modern('src/core/client.js',     'dist/core'),
  ...plugins.flatMap(p => modern(`src/plugins/${p}/index.js`, `dist/plugins/${p}`)),
  ...browserPlugins.flatMap(p => modern(`src/plugins/browser/${p}/index.js`, `dist/plugins/browser/${p}`)),
  ...['browser','edge'].flatMap(a => modern(`src/adapters/${a}/index.js`, `dist/adapters/${a}`)),

  ...legacyConfigs,

  ...modern('src/testing/index.js', 'dist/testing'),
  // Dedicated subpath for the vitest-only freeze-time helper. Kept separate
  // from the main testing barrel so consumers using non-vitest runners can
  // still import the rest of the testing helpers without `vitest` present.
  ...modern('src/testing/freeze-time.js', 'dist/testing').map(c => ({
    ...c,
    output: { ...c.output, file: c.output.file.replace('index', 'freeze-time') },
  })),
];
