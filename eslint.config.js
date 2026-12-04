import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['deps', '**/dist']),
  {
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/**/*.test.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    // Neither browser nor Node globals: the core package runs in both.
    languageOptions: { ecmaVersion: 2023, globals: globals['shared-node-browser'] },
  },
  {
    files: ['packages/web/src/**/*.{ts,tsx}', 'packages/web/vite.config.ts'],
    ignores: ['packages/web/src/**/*.test.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat['recommended-latest'],
    ],
    languageOptions: { ecmaVersion: 2023, globals: globals.browser },
  },
  {
    files: ['packages/server/src/**/*.ts', 'packages/cli/src/**/*.ts'],
    ignores: ['packages/*/src/**/*.test.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2023, globals: globals.node },
  },
  {
    files: ['bin/*.mjs', 'bin/doc-review', 'bin/doc-review-server'],
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: globals.node },
  },
  {
    files: [
      'packages/*/src/**/*.test.{ts,tsx}',
      'packages/*/test/**/*.ts',
      'e2e/**/*.ts',
      'packages/*/vitest.config.ts',
      'vitest.config.ts',
      'scripts/**/*.{js,mjs,ts}',
      'eslint.config.js',
    ],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { ecmaVersion: 2023, globals: { ...globals.node, ...globals.browser } },
  },
]);
