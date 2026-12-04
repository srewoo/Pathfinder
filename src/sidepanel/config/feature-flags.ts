import type { Tab } from '../components/layout/TabNav';

/**
 * Side-panel feature flags.
 *
 * The Analysis tab (API coverage, WCAG audit, OpenAPI contract checks) is hidden
 * while the product focuses on its core loop — explore, learn, generate, run.
 * The engine and message handlers stay intact, so turning the flag back on is a
 * one-line, reversible change rather than a re-implementation.
 */
export const FEATURE_FLAGS = {
  analysisTab: false,
} as const;

/** Whether a tab is reachable in this build. */
export function isTabEnabled(tab: Tab): boolean {
  if (tab === 'analysis') return FEATURE_FLAGS.analysisTab;
  return true;
}
