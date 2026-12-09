import { defineConfig } from 'vitest/config';

// The yardstick (npm run yardstick): today's drawing measured at every test junction, apart from the tests, as it takes
// minutes rather than seconds. The same setup as the tests (vitest.config.ts), with iD loaded.
export default defineConfig({
  test: {
    css: true,
    environment: 'jsdom',
    globals: true,
    include: ['test/yardstick/run.ts'],
    setupFiles: ['./test/spec_helpers.ts'],
    execArgv: [
        '--no-experimental-webstorage'
    ],
    testTimeout: 4 * 60 * 60 * 1000
  },
});
