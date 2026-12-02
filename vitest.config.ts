import { defineConfig } from 'vitest/config';

if (!process.env.DOC_REVIEW_CORPUS) {
  console.warn(
    'DOC_REVIEW_CORPUS is not set, so the corpus tests skip. scripts/build-corpus.mjs builds a corpus.',
  );
}

export default defineConfig({
  test: {
    projects: ['packages/core', 'packages/web'],
  },
});
