import { defineConfig } from 'vitest/config';

/** Unit tests (tests/): the kit's http and storage, the auth and route logic, the CSS scoper, the access policy. Node environment: no DOM; the browser behaviour is e2e/. */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
