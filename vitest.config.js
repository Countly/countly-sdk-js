import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    // the loader imports the SDK by its package name, which the tests resolve to the source
    alias: { 'countly-sdk-javascript/legacy': fileURLToPath(new URL('./src/legacy/index.js', import.meta.url)) },
  },
  test: {
    environment: 'happy-dom',
    globals: false,
    include: ['tests/unit/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov', 'json-summary'],
      include: ['src/**/*.js'],
      exclude: ['src/legacy/**', 'src/testing/**', 'src/entries/**'],
      thresholds: {
        lines: 89,
        branches: 78,
        functions: 76,
        statements: 89,
      },
    },
    setupFiles: ['./tests/unit/setup.js'],
    fakeTimers: {
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'Date', 'performance'],
    },
  },
});
