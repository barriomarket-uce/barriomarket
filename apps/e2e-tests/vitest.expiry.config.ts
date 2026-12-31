import { defineConfig } from 'vitest/config';

// The last phase (target "e2e-expiry"): inventory-service gives 20 s to pay (docker-compose.expiry.yml), so it runs after
// every other test of the stack. Its last case is the final check of stock, money and orders.
export default defineConfig({
  test: {
    include: ['expiry/**/*.e2e.ts'],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
    reporters: ['default', 'junit'],
    outputFile: { junit: 'reports/e2e-expiry-junit.xml' },
  },
});
