import { defineConfig } from 'expect-node/config';

export default defineConfig({
  files: ['test/**/*.test.ts'],
  compatibility: 'vitest',
  // The exclude replaces the default one of node, which leaves out src/testing/test-adapter.ts by its name.
  coverage: { include: ['src/**/*.ts'], exclude: ['test/**'], lines: 100, branches: 100, functions: 100 },
});
