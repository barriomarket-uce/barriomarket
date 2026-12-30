import { defineConfig } from 'vitest/config';

// Integration tests (target "integration-test"): the whole service, with a real Redis. Needs Docker.
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
