// Writes the drop-in build of this repository into a checkout of countly-sdk-web, as the SDK files that repository
// serves, with their version. Its tests, examples and CHANGELOG stay as they are, so that running them there shows
// whether a site would notice a difference. Nothing is committed.
// Usage: npm run sync:web -- [path to countly-sdk-web] [--no-build]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WEB_FILES, isLower, withVersion } from './sync-web/files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const web = resolve(args.find((arg) => !arg.startsWith('--')) ?? join(root, '..', 'countly-sdk-web'));

const fail = (message) => {
  console.error(`sync:web, ${message}`);
  process.exit(1);
};
const read = (file) => readFileSync(file, 'utf8');
const packageOf = (folder) => JSON.parse(read(join(folder, 'package.json')));

if (!existsSync(join(web, 'package.json')) || packageOf(web).name !== 'countly-sdk-web') {
  fail(`no countly-sdk-web repository at ${web}; pass its path as the first argument`);
}
const { version } = packageOf(root);
const before = packageOf(web).version;

if (!args.includes('--no-build') && spawnSync('npm', ['run', 'build'], { cwd: root, shell: true, stdio: 'inherit' }).status !== 0) fail('the build failed');

for (const [to, from, rewrite] of WEB_FILES) {
  if (!existsSync(join(root, from))) fail(`${from} is missing; run it without --no-build`);
  mkdirSync(dirname(join(web, to)), { recursive: true });
  writeFileSync(join(web, to), rewrite(read(join(root, from))));
}
for (const file of ['package.json', 'package-lock.json']) {
  if (existsSync(join(web, file))) writeFileSync(join(web, file), withVersion(read(join(web, file)), version));
}

for (const file of ['countly.js', 'countly.min.js']) {
  const path = JSON.stringify(join(web, 'lib', file));
  const { status, stdout, stderr } = spawnSync(process.execPath, ['-e', `process.stdout.write(require(${path}).sdk_version())`], { encoding: 'utf8' });
  if (status !== 0 || stdout !== version) fail(`lib/${file} does not load and report ${version}:\n${stderr || stdout}`);
}

console.log(`sync:web, wrote ${WEB_FILES.map(([to]) => to).join(', ')} at version ${version} into ${web}`);
if (isLower(version, before)) console.warn(`sync:web, ${version} is lower than the version countly-sdk-web had, ${before}`);
