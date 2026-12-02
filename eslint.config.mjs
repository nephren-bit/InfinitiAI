export default [
  {
    files: ['public/app/assets/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        location: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        Blob: 'readonly',
        Image: 'readonly',
        createImageBitmap: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        Promise: 'readonly',
        console: 'readonly',
        jQuery: 'readonly',
        $: 'readonly',
        Contracts: 'readonly',
        SkillSearch: 'readonly',
        Store: 'readonly',
        Backend: 'readonly',
        UI: 'readonly',
        OCR: 'readonly',
        HSNV_CONFIG: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-redeclare': 'error',
      'no-implied-eval': 'error',
      'eqeqeq': ['error', 'smart']
    }
  },
  {
    files: ['tools/**/*.mjs', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        Blob: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        document: 'readonly',
        location: 'readonly',
        URLSearchParams: 'readonly',
        Store: 'readonly',
        Contracts: 'readonly',
        SkillSearch: 'readonly',
        Backend: 'readonly',
        $: 'readonly'
      }
    },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-redeclare': 'error'
    }
  }
];
