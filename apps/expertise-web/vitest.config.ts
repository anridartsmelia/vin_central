import { defineConfig } from 'vitest/config';

/** Unit tests (tests/): the Georgian dictionary and formatters, the page logic. Node environment; the browser is e2e/. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
