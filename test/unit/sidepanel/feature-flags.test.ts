import { describe, it, expect } from 'vitest';
import { FEATURE_FLAGS, isTabEnabled } from '../../../src/sidepanel/config/feature-flags';
import { useNavigationStore } from '../../../src/sidepanel/stores/navigation-store';
import { TOUR_STEPS } from '../../../src/sidepanel/components/onboarding/OnboardingTour';
import { TOUR_STEP_COUNT } from '../../../src/sidepanel/stores/onboarding-store';

describe('hidden Analysis tab', () => {
  it('given_the_default_build_then_analysis_is_disabled', () => {
    expect(FEATURE_FLAGS.analysisTab).toBe(false);
    expect(isTabEnabled('analysis')).toBe(false);
    expect(isTabEnabled('results')).toBe(true);
  });

  it('given_a_request_to_open_analysis_then_navigation_stays_put', () => {
    useNavigationStore.getState().setActiveTab('results');
    useNavigationStore.getState().setActiveTab('analysis');
    expect(useNavigationStore.getState().activeTab).toBe('results');
  });

  it('given_the_tour_then_no_step_points_at_a_hidden_tab_and_the_count_matches', () => {
    expect(TOUR_STEPS.some((step) => step.tab === 'analysis')).toBe(false);
    expect(TOUR_STEP_COUNT).toBe(TOUR_STEPS.length);
  });
});
