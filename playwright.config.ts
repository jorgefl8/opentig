import { defineConfig, devices } from '@playwright/test';

// End-to-end tests drive the real browser UI served by the built OpenTig
// server (`pnpm run build:server`). Each worker starts its own isolated server.
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  outputDir: 'test-results/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // The longest journeys take about 25 s, and a busy machine can hold any step for several seconds.
  // Both limits only stop a hang; what a journey expects is in the journey.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
