import { defineConfig } from 'vitest/config';
import { CORPUS, NO_CORPUS } from './packages/core/test/documents';

if (!CORPUS) {
  console.warn(`The corpus tests skip, with ${NO_CORPUS}. scripts/build-corpus.mjs builds one.`);
}

export default defineConfig({
  test: {
    projects: ['packages/core', 'packages/web', 'packages/server', 'packages/cli'],
  },
});
