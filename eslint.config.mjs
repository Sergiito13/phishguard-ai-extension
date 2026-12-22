import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['node_modules/**', '.output/**', '.wxt/**', 'dist/**', 'coverage/**'],
  },

  js.configs.recommended,

  ...tseslint.configs.recommended,

  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-undef': 'off',
    },
  },

  {
    files: ['**/*.tsx'],
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: reactHooks.configs.flat.recommended.rules,
  },

  // Production diagnostics must pass through the closed, privacy-safe logger.
  {
    files: ['{entrypoints,lib,i18n,types}/**/*.{ts,tsx,js,mjs}'],
    ignores: ['**/*.{test,spec}.{ts,tsx,js,mjs}', 'lib/diagnostics/privacyLogger.ts'],
    rules: {
      'no-console': 'error',
      'no-restricted-globals': ['error', { name: 'console', message: 'Use the privacy logger.' }],
      'no-restricted-properties': [
        'error',
        { object: 'globalThis', property: 'console', message: 'Use the privacy logger.' },
        { object: 'window', property: 'console', message: 'Use the privacy logger.' },
        { object: 'self', property: 'console', message: 'Use the privacy logger.' },
      ],
    },
  },

  prettier,
);
