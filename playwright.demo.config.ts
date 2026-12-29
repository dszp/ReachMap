import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

/** Opens every page of the demo. With SCREENSHOTS=1 it also takes the pictures for the docs. */
export default defineConfig({
  ...base,
  testDir: './demo',
  outputDir: './test-results/demo',
  globalSetup: './demo/setup.ts',
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 900 }, colorScheme: 'light' } },
  ],
});
