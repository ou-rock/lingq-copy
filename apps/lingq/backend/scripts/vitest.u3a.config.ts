import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['scripts/u3a-llm-feasibility-spike.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
  },
});
