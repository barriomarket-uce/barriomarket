import { defineConfig } from 'vitest/config';

// Unit tests (target "test"): no Docker.
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    // Another time zone than the one of the stores: nothing can depend on the one of the computer
    env: { TZ: 'Asia/Tokyo' },
    coverage: {
      provider: 'v8',
      include: ['src/domain/**/*.ts', 'src/app/**/*.ts'],
      exclude: ['**/*.spec.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
