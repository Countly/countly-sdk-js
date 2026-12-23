// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { isLower, toWebBundle, toWebLoader, toWebLoaderTypes, toWebTypes, toWebWorker, withVersion } from '../../../scripts/sync-web/files.mjs';

const read = (file) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');

describe('sync:web, the files for countly-sdk-web', () => {
  it('a bundle gets the banner and loses its source map line', () => {
    expect(toWebBundle('!function(){}();\n//# sourceMappingURL=index.umd.min.js.map')).toBe('/*! Countly Web SDK | https://github.com/Countly/countly-sdk-web | MIT License */\n!function(){}();\n');
  });

  it('the loader loads the SDK of its own package', () => {
    expect(toWebLoader("loading = import('countly-sdk-javascript/legacy');\n")).toBe('loading = import("countly-sdk-web");\n');
    expect(() => toWebLoader('nothing to load')).toThrow(/exactly once/);
  });

  it('the push worker names the file that a site imports from countly-sdk-web', () => {
    const worker = toWebWorker(read('worker/countly_sw.js'));
    expect(worker).toContain('countly-sdk-web@<version>/lib/countly_sw.js');
    expect(worker).not.toContain('countly-sdk-javascript');
  });

  it('the declarations are those of the module "countly-sdk-web", with every member of the classic API', () => {
    const text = toWebTypes(read('src/legacy/countly-legacy.d.ts'));
    const file = ts.createSourceFile('countly.d.ts', text, ts.ScriptTarget.Latest, true);
    expect(/** @type {any} */ (file).parseDiagnostics).toEqual([]);
    const module = file.statements.find((statement) => ts.isModuleDeclaration(statement) && statement.name.text === 'countly-sdk-web');
    const [namespace] = module.body.statements;
    expect(namespace.name.text).toBe('Countly');
    const names = namespace.body.statements.filter(ts.isFunctionDeclaration).map((statement) => statement.name.text);
    expect(names).toEqual(expect.arrayContaining(['init', 'add_event', 'track_pageview', 'add_consent', 'change_id']));
    const loader = toWebLoaderTypes(read('src/legacy/countly-loader.d.ts'));
    expect(loader).toContain('import Countly from "countly-sdk-web";');
    expect(loader).not.toContain("'./index'");
  });

  it('the version goes into package.json and the root of the lockfile, and a lower one is noticed', () => {
    const lock = JSON.parse(withVersion(JSON.stringify({ version: '1.0.0', packages: { '': { version: '1.0.0' }, 'node_modules/a': { version: '1.0.0' } } }), '2.0.0'));
    expect([lock.version, lock.packages[''].version, lock.packages['node_modules/a'].version]).toEqual(['2.0.0', '2.0.0', '1.0.0']);
    expect([isLower('26.6.0', '26.8.1'), isLower('26.8.1', '26.8.1'), isLower('26.10.0', '26.8.1')]).toEqual([true, false, false]);
  });
});
