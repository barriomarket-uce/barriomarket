import { defineConfig } from 'vitest/config';

// End-to-end suite (target "e2e"): needs the Compose stack and courier-sim (see README.md).
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.ts'],
    globalSetup: ['e2e/wait-for-catalog.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    reporters: ['default', 'junit'],
    outputFile: { junit: 'reports/e2e-junit.xml' },
  },
});
