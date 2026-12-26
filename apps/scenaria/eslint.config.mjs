import eslint from '@eslint/js';
import { productBoundaries } from '@slotbench/lint/product-boundaries';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['apps/scenaria/{dist,playwright-report,test-results}/']),
  productBoundaries('scenaria'),
  { linterOptions: { noInlineConfig: true } },
  {
    files: ['**/*.{js,mjs,cjs,jsx}'],
    extends: [eslint.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node, parserOptions: { ecmaFeatures: { jsx: true } } },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [eslint.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // The app's TypeScript program includes its libraries outside the app directory.
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: { '@typescript-eslint/no-unsafe-type-assertion': 'error' },
  },
);
