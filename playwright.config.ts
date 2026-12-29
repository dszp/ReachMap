import { defineConfig, devices } from '@playwright/test';

const phone = { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true };
const desktop = { viewport: { width: 1280, height: 800 } };

const lightOnly = '**/behavior.spec.ts';

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/e2e',
  // Starts pnpm dev's server with a new database in a temporary folder, and stops it afterwards.
  globalSetup: './e2e/setup.ts',
  fullyParallel: true,
  workers: 4,
  forbidOnly: true,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    // Only for this server, which makes its own certificate.
    ignoreHTTPSErrors: true,
    // Not UTC, so that a time in UTC would show.
    timezoneId: 'America/New_York',
  },
  projects: [
    { name: 'phone-light', use: { ...phone, colorScheme: 'light' } },
    { name: 'phone-dark', testIgnore: lightOnly, use: { ...phone, colorScheme: 'dark' } },
    { name: 'desktop-light', use: { ...desktop, colorScheme: 'light' } },
    { name: 'desktop-dark', testIgnore: lightOnly, use: { ...desktop, colorScheme: 'dark' } },
  ],
});
