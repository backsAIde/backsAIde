// Test runner setup: TypeScript through tsx, with the JSX settings of the web UI (Preact) for its component tests.
process.env.TSX_TSCONFIG_PATH ??= 'packages/ui/tsconfig.json';
await import('tsx');
