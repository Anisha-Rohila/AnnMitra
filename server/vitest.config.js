import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // One shared in-memory replica set for database tests (see tests/globalSetup.js).
    globalSetup: ['tests/globalSetup.js'],
    // First run downloads the MongoDB binary used by mongodb-memory-server.
    hookTimeout: 180_000,
    testTimeout: 30_000,
  },
});
