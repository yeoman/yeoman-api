import { defineConfig } from 'expect-node/config';

export default defineConfig({
  files: ['test/**/*.test.ts'],
  compatibility: 'vitest',
  coverage: { include: ['src/**/*.ts'], lines: 100, branches: 100, functions: 100 },
});
