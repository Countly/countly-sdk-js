import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { rollup } from 'rollup';
import config from '../../../rollup.config.js';

const SOURCE = `
export default async function visitAll(items) {
  const seen = [];
  for (const item of [...new Set(items)]) {
    try { await null; seen.push(item); } finally { seen.push('done'); }
  }
  return seen;
}`;

/**
 * Build a small async module with the settings of the script-tag bundle.
 * @returns {Promise<string>} the UMD code
 */
async function buildAsScriptTag() {
  const { plugins, output } = config.find((c) => c.output.file === 'dist/legacy/index.umd.js');
  const virtual = {
    name: 'virtual-entry',
    resolveId: (id) => (id === 'entry.js' ? id : null),
    load: (id) => (id === 'entry.js' ? SOURCE : null),
  };
  const bundle = await rollup({ input: 'entry.js', plugins: [virtual, ...plugins] });
  const { output: [chunk] } = await bundle.generate({ ...output, name: 'visitAll', sourcemap: false });
  return chunk.code;
}

/**
 * What old libraries such as MooTools replace: a Function.prototype.bind that
 * loses the arguments given with it, and an Array.from that does not read a
 * Set.
 */
const OLD_LIBRARY = `
Array.from = function (item) { return Array.isArray(item) ? item : [item]; };
Function.prototype.bind = function (owner, args) {
  var fn = this;
  return function () { return fn.apply(owner, args == null ? arguments : [].concat(args)); };
};`;

describe('script-tag bundle on a page with an old library', () => {
  it('finishes its async functions and reads a Set when the library replaced bind and Array.from', async () => {
    const context = vm.createContext({}, { microtaskMode: 'afterEvaluate' });
    const code = await buildAsScriptTag();
    const page = `${OLD_LIBRARY}\n${code}\nvar result; visitAll(['a', 'b', 'a']).then(function (seen) { result = seen.join(); });`;
    vm.runInContext(page, context, { timeout: 3000 });
    expect(context.result).toBe('a,done,b,done');
  }, 30000);
});
