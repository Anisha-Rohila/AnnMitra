import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // First run downloads the MongoDB binary used by mongodb-memory-server.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});
