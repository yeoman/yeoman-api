import { defineConfig } from 'expect-node/config';

export default defineConfig({
  files: ['test/**/*.test.ts'],
  compatibility: 'vitest',
  forbidOnly: true,
  coverage: { include: ['src/**/*.ts'] },
});
