import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['public/appearance/forest.js', 'dist', '.venv', '.venv_chat', 'node_modules']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
      // Stricter in react-hooks 7.1, and they flag working patterns here: loading on mount, and a ref holding the
      // latest value for async code. Warnings until someone rewrites those, not errors that block every commit.
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  {
    files: ['extension/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.webextensions,
        ...globals.serviceworker,
      },
    },
  },
  {
    // Fixture-generating tests read/write files by node:fs and gate the
    // write path on an env var — both are Node-only, not browser globals.
    files: ['src/utils/segmentation.fixtures.test.js'],
    languageOptions: {
      globals: { ...globals.browser, process: 'readonly' },
    },
  },
])
