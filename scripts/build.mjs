import { rm, copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const run = (cmd, args) => new Promise((res, rej) => {
  const p = spawn(cmd, args, { stdio: 'inherit', shell: true });
  p.on('exit', code => code === 0 ? res() : rej(new Error(`${cmd} ${args.join(' ')} exited ${code}`)));
});

await rm('dist', { recursive: true, force: true });
await Promise.all([
  run('rollup', ['-c']),
  run('tsc', ['-p', 'tsconfig.types.json']),
]);
// The script-tag bundles promise an ES5 syntax floor; fail the build if a
// change raised it (see scripts/legacy-bundle-check.mjs for the rules).
await run('node', ['scripts/legacy-bundle-check.mjs', 'dist/legacy/index.umd.js', 'dist/legacy/index.umd.min.js']);
// The legacy entry ships hand-written declarations (the public `Countly.*`
// API) in place of the JSDoc-inferred ones tsc emits for it.
await copyFile('src/legacy/countly-legacy.d.ts', 'dist/types/legacy/index.d.ts');
await copyFile('src/legacy/countly-loader.d.ts', 'dist/types/legacy/loader.d.ts');
await copyFile('src/entries/client-types.d.ts', 'dist/types/entries/client-types.d.ts');
// A project may check the type files of its packages too (skipLibCheck: false).
await run('tsc', ['--noEmit', '--strict', '--skipLibCheck', 'false', '--target', 'es2020', '--lib', 'es2020,dom', '--module', 'esnext', '--moduleResolution', 'bundler',
  ...['entries/browser', 'entries/edge', 'legacy/index', 'legacy/loader', 'testing/index', 'adapters/browser/index', 'adapters/edge/index'].map((name) => `dist/types/${name}.d.ts`)]);
// TypeScript takes a .d.ts for the module type of the closest package.json, so
// projects that use require() get their own copy next to one that says CommonJS.
await cp('dist/types', 'dist/types-cjs', { recursive: true });
await writeFile('dist/types-cjs/package.json', '{ "type": "commonjs" }\n');
// Glob-safe alias for the cypress harness: the legacy specs intercept
// `**/i?**` (the /i ingestion endpoint), and that minimatch pattern ALSO
// matches `/dist/legacy/[i]ndex.esm.js`. Fixture pages and test workers
// import this alias instead, so no SDK subresource URL ever collides with
// the endpoint glob.
await copyFile('dist/legacy/index.esm.js', 'dist/legacy/sdk.esm.js');
// The web push service worker sites serve from their own origin, stamped with
// this version so the page can tell when a site serves an older copy.
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const worker = await readFile('worker/countly_sw.js', 'utf8');
await writeFile('dist/countly_sw.js', worker.split('__SDK_VERSION__').join(version));
console.log('Build complete.');
