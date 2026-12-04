import { defineConfig } from 'vite';

/**
 * Planner A/B tier: the shipped interactive planner, a real model and a real
 * browser, comparing selector vs indexed element selection. Its own command
 * because it spends money and needs a key; without one it SKIPS.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/evaluation/planner-ab.test.ts'],
    testTimeout: 60 * 60_000,
    hookTimeout: 60_000,
    // The token counters and spend cap are process-global.
    fileParallelism: false,
  },
});
