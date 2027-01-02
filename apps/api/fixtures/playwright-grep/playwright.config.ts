import { defineConfig } from '@playwright/test';

// Run by src/services/grep-invert.test.ts. No test opens a browser, and the
// files are not named `.spec.ts`, so that Vitest leaves them alone.
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.pw.ts',
  projects: process.env.ONE_PROJECT ? [{ name: 'chromium' }] : [{ name: 'chromium' }, { name: 'mobile chromium' }],
});
