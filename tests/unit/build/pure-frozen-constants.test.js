import { describe, it, expect } from 'vitest';
import { parseAst } from 'rollup/parseAst';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Lists the JavaScript files below a folder.
 * @param {string} dir - the folder
 * @returns {string[]} the file paths
 */
const jsFiles = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return jsFiles(path);
  return path.endsWith('.js') ? [path] : [];
});

/**
 * Names the module-level constants of a source text that are made with `Object.freeze(...)` without a pure mark.
 * Bundlers that do not know `Object.freeze` keep such a call, and the frozen value, in every page that loads the file.
 * @param {string} code - the source text of a module
 * @returns {string[]} the names of the constants
 */
const unmarkedFreezes = (code) => {
  const names = [];
  for (let statement of parseAst(code).body) {
    if (statement.type === 'ExportNamedDeclaration' && statement.declaration) statement = statement.declaration;
    if (statement.type !== 'VariableDeclaration') continue;
    for (const declarator of statement.declarations) {
      const init = declarator.init;
      const isFreeze = !!init && init.type === 'CallExpression' && init.callee.type === 'MemberExpression'
        && init.callee.object.name === 'Object' && init.callee.property.name === 'freeze';
      if (isFreeze && !/[@#]__PURE__/.test(code.slice(declarator.id.end, init.start))) names.push(declarator.id.name);
    }
  }
  return names;
};

describe('module-level frozen constants', () => {
  it('are found by the check when they carry no pure mark', () => {
    expect(unmarkedFreezes('export const A = Object.freeze({ a: 1 });\nconst B = Object.freeze([]);')).toEqual(['A', 'B']);
    expect(unmarkedFreezes('export const A = /* @__PURE__ */ Object.freeze({ a: 1 });\nconst B = /*#__PURE__*/ Object.freeze([]);')).toEqual([]);
  });

  it('are marked pure in every source file, so that bundlers drop the ones a page does not use', () => {
    const unmarked = jsFiles(join(root, 'src')).flatMap((file) => unmarkedFreezes(readFileSync(file, 'utf8'))
      .map((name) => `${relative(root, file).replace(/\\/g, '/')}: ${name}`));
    expect(unmarked).toEqual([]);
  });
});
