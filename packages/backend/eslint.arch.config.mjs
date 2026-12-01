// @ts-check
import tseslint from 'typescript-eslint';

/**
 * Forbid importing the given `src/<module>` directories, by absolute path
 * (`src/auth/x`) or by relative path (`../auth/x`), so a layer rule cannot
 * be sidestepped by spelling the import differently.
 *
 * @param {string[]} modules
 */
function forbidModules(modules) {
  return modules.flatMap((name) => [
    { group: [`src/${name}/*`] },
    { regex: `^(\\.\\./)+${name}(/|$)` },
  ]);
}

export default tseslint.config(
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    // Only the layer rules below run here, but source files carry inline
    // `eslint-disable` comments for the main config's typescript-eslint
    // rules. Registering the plugin keeps those names defined; they are not
    // enabled, so the comments are expected to be unused here.
    plugins: { '@typescript-eslint': tseslint.plugin },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  },
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['src/*/*.controller'],
              message:
                'Do not import controllers via absolute module paths. Use services/providers.',
            },
            {
              group: ['src/*/*.module'],
              message:
                'Do not import Nest modules via absolute module paths. Wire modules in decorators.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/database/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: forbidModules([
            'auth',
            'user',
            'document',
            'datasource',
            'share-link',
          ]),
        },
      ],
    },
  },
  {
    files: ['src/auth/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: forbidModules(['document', 'datasource', 'share-link']),
        },
      ],
    },
  },
  {
    files: ['src/user/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: forbidModules([
            'auth',
            'document',
            'datasource',
            'share-link',
          ]),
        },
      ],
    },
  },
);
