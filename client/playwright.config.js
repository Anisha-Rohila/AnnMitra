import { defineConfig, devices } from '@playwright/test';
import { E2E } from './e2e/constants.mjs';

/*
 * End-to-end tests (ADR-0014): the production build of the client (`vite preview`) talking to
 * the real API through the preview proxy, as in a same-origin deployment. Uses the installed
 * Google Chrome, so no browser download is needed (`channel: 'chrome'`).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // A focused test (`.only`) fails the CI run instead of silently skipping the rest.
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: E2E.clientOrigin,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    channel: 'chrome',
    // Entrance animations are skipped under reduced motion (ADR-0010), so axe checks settled
    // colours rather than a frame mid-fade (CI run 51107169660 failed on opacity 0.001).
    reducedMotion: 'reduce',
  },
  webServer: [
    {
      command: 'node e2e/stack.mjs',
      port: E2E.apiPort,
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'pipe',
    },
    {
      command: `npx vite build && npx vite preview --port ${E2E.clientPort} --strictPort`,
      port: E2E.clientPort,
      timeout: 180_000,
      reuseExistingServer: false,
      env: { ANNMITRA_API_URL: `http://localhost:${E2E.apiPort}` },
    },
  ],
});
