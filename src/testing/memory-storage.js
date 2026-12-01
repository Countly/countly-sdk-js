/**
 * In-memory Storage adapter. Same async contract as production adapters.
 * @returns {import('../core/types.js').Storage}
 */
export function memoryStorage() {
  const map = new Map();
  return {
    async get(key)        { return map.has(key) ? map.get(key) : null; },
    async set(key, value) { map.set(key, value); },
    async remove(key)     { map.delete(key); },
    async keys(prefix)    {
      const all = [...map.keys()];
      return prefix ? all.filter(k => k.startsWith(prefix)) : all;
    },
    async destroy()       { map.clear(); },
  };
}
