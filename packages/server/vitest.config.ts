import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    name: 'server',
    environment: 'node',
    globalSetup: ['../../scripts/test-bundle-setup.ts'],
    // Some tests start real server processes.
    testTimeout: 30_000,
  },
});
