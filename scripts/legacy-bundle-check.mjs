// Browser-floor guard for the script-tag bundles (dist/legacy/index.umd*.js):
// the file must parse as ES2019 and must not use syntax or browser APIs above
// the documented floor (Chrome 71, Firefox 65, Safari 12.1, Edge 79). Run by
// scripts/build.mjs after every build; also usable directly:
// node scripts/legacy-bundle-check.mjs <file> [<file> ...]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import * as acorn from 'acorn';

const BANNED_IDENTIFIERS = new Set(['URLSearchParams', 'structuredClone', 'queueMicrotask', 'WeakRef', 'FinalizationRegistry']);
// Array.from is old enough, but MooTools and Prototype.js replace it with one that does not read a Set or a Map
const BANNED_STATIC_MEMBERS = new Set(['Object.fromEntries', 'Object.hasOwn', 'Promise.allSettled', 'Promise.any', 'Array.from']);
const BANNED_METHODS = new Set(['padStart', 'padEnd', 'replaceAll', 'flatMap', 'flat', 'at', 'trimStart', 'trimEnd', 'matchAll']);

const walk = (node, visit, parent = null) => {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child.type === 'string') walk(child, visit, node);
    } else if (value && typeof value.type === 'string') {
      walk(value, visit, node);
    }
  }
};

const memberName = (node) => {
  if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier') return null;
  return node.property.name;
};

/**
 * Check a bundle's source against the script-tag browser floor.
 * @param {string} source
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function checkLegacyBundle(source) {
  const problems = [];
  let ast;
  try {
    ast = acorn.parse(source, { ecmaVersion: 2019, sourceType: 'script', locations: true, allowReturnOutsideFunction: true });
  } catch (e) {
    return { ok: false, problems: [`syntax above ES2019: ${e.message}`] };
  }
  const at = (node) => `line ${node.loc.start.line}`;
  walk(ast, (node, parent) => {
    // Firefox reads (?<...), \p{...} and the s flag from version 78 on, Safari a lookbehind from 16.4 on
    if (node.regex && (/\(\?<|\\p\{/i.test(node.regex.pattern) || /[sdv]/.test(node.regex.flags))) problems.push(`regular expression /${node.regex.pattern}/${node.regex.flags} used (${at(node)})`);
    if (node.type === 'Identifier') {
      const isPropertyName = parent && parent.type === 'MemberExpression' && parent.property === node && !parent.computed;
      const isObjectKey = parent && parent.type === 'Property' && parent.key === node && !parent.computed;
      if (isPropertyName || isObjectKey) return;
      if (BANNED_IDENTIFIERS.has(node.name)) problems.push(`${node.name} used (${at(node)})`);
      if (node.name === 'globalThis' && parent && parent.type === 'MemberExpression' && parent.object === node) {
        problems.push(`globalThis.${memberName(parent) ?? '?'} accessed without a guard (${at(node)})`);
      }
      return;
    }
    if (node.type === 'MemberExpression' && node.object.type === 'Identifier') {
      const full = `${node.object.name}.${memberName(node) ?? ''}`;
      if (BANNED_STATIC_MEMBERS.has(full)) problems.push(`${full} used (${at(node)})`);
      return;
    }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      const method = memberName(node.callee);
      if (method && BANNED_METHODS.has(method)) problems.push(`.${method}() used (${at(node)})`);
      // a bind that an old library replaced loses these arguments
      if (method === 'bind' && node.arguments.length > 1) problems.push(`.bind() with arguments used (${at(node)})`);
    }
  });
  return { ok: problems.length === 0, problems };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  let failed = false;
  for (const file of process.argv.slice(2)) {
    const result = checkLegacyBundle(readFileSync(file, 'utf8'));
    if (result.ok) {
      console.log(`legacy bundle check: ${file} OK (ES2019 syntax, floor APIs only)`);
    } else {
      failed = true;
      console.error(`legacy bundle check: ${file} FAILED`);
      for (const p of result.problems.slice(0, 20)) console.error(`  - ${p}`);
      if (result.problems.length > 20) console.error(`  ... ${result.problems.length - 20} more`);
    }
  }
  process.exit(failed ? 1 : 0);
}
