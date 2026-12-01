module.exports = {
  root: true,
  env: { es2022: true, browser: true, node: true },
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['jsdoc'],
  extends: ['eslint:recommended', 'plugin:jsdoc/recommended'],
  rules: {
    'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    'no-console': 'warn',
    'jsdoc/require-jsdoc': 'off',
    'jsdoc/require-param-description': 'off',
  },
};
