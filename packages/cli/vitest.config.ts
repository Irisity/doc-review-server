import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'cli',
    environment: 'node',
    globalSetup: ['../../scripts/test-bundle-setup.ts'],
    // Each test starts real processes, and some start a server.
    testTimeout: 30_000,
  },
});
