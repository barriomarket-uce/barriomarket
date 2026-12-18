import { defineConfig } from 'vitest/config';

// Unit tests of the helpers (target "test"): no Docker, no network.
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
  },
});
