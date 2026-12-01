/**
 * In-memory Storage adapter for edge runtimes.
 *
 * Edge runtimes (Cloudflare Workers, Vercel Edge, Deno Deploy) do not provide
 * a stable per-isolate filesystem or `localStorage`. This adapter keeps state
 * in a process-local `Map`, which means data is lost when the isolate is
 * evicted — appropriate only for short-lived, ephemeral request scopes.
 *
 * For persistent edge usage (Cloudflare KV, Vercel Edge Config, Durable
 * Objects), supply your own Storage adapter that conforms to the contract in
 * `src/core/types.js` and pass it to `createClient`.
 */
export function edgeStorage() {
  const map = new Map();
  return {
    async get(key)        { return map.has(key) ? map.get(key) : null; },
    async set(key, value) { map.set(key, value); },
    async remove(key)     { map.delete(key); },
    async keys(prefix)    {
      const all = [...map.keys()];
      return prefix ? all.filter((k) => k.startsWith(prefix)) : all;
    },
  };
}
