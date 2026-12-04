import { defineConfig } from 'vite';

/**
 * Real-browser driver checks: layout-dependent behaviour (iframe geometry,
 * trusted CDP input) that jsdom cannot observe. Needs Playwright Chromium; no
 * extension, no model, no network.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/evaluation/frame-driver.test.ts', 'test/evaluation/widget-coverage.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
