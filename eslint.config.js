import tseslint from 'typescript-eslint';
export default tseslint.config(
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/no-explicit-any': 'error' } },
  // No stray debug output in product code (review 6.1, IR-4): errors and warnings only. The command line is the one
  // place that writes normal output.
  { files: ['packages/*/src/**/*.{ts,tsx}'], rules: { 'no-console': ['error', { allow: ['error', 'warn'] }] } },
  { files: ['packages/server/src/cli.ts', 'packages/server/src/importvault.ts', 'packages/server/src/ext/cli.ts', 'packages/server/src/rechner/agent.ts'], rules: { 'no-console': 'off' } },
  // HTTP tests read loosely typed JSON responses; production code stays free of any.
  { files: ['**/test/**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
  { ignores: ['**/dist/**', '**/dist-types/**', '**/dist-web/**', '**/*.generated.ts', 'packages/android/**', 'packages/extensions/vendor/**', '**/node_modules/**'] },
);
