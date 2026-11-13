import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['shared/**/*.test.ts', 'server/**/*.test.ts', 'web/src/**/*.test.{ts,tsx}', 'cli/**/*.test.{ts,mjs}'],
    environment: 'node',
    passWithNoTests: true,
  },
});
