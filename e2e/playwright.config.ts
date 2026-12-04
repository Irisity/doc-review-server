import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  globalSetup: './global-setup.ts',
  // Each test starts its own server on its own data directory and port.
  fullyParallel: true,
  timeout: 60_000,
  reporter: 'list',
  use: { browserName: 'chromium', trace: 'retain-on-failure' },
  // dist/ is ignored by git, like every build folder.
  outputDir: 'dist/test-results',
});
