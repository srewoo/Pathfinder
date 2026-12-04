import { defineConfig } from 'vite';

/**
 * The live-model evaluation tier — its own config and command.
 *
 * Separate from `vitest.evaluation.config.ts` because it calls a paid API and
 * needs a key. Folding it into `npm run evaluate` would make that command either
 * spend money or fail on a clean checkout. Without credentials it SKIPS and says
 * why; it never reports a pass it did not earn.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/evaluation/live-model.test.ts'],
    // Network latency x samples x scenarios. A timeout here would read as a model
    // failure when it is only a slow provider.
    testTimeout: 30 * 60_000,
    hookTimeout: 60_000,
    // One run at a time: the spend cap and token counters are process-global.
    fileParallelism: false,
  },
});
