/**
 * The arithmetic of the live-model tier. No model, no driver — the point is that
 * the rules which keep the measurement honest are pinned independently of any
 * provider's behaviour.
 */
import { describe, it, expect } from 'vitest';
import {
  aggregate,
  classifyRuns,
  falsePositiveGate,
  rate,
  tally,
  type SampleOutcome,
  type SampleRecord,
  type VariantRun,
} from '../../evaluation/live-model-scoring';
import { formatResults } from '../../evaluation/live-model-report';
import { formatLiveModel, planLiveModelRun } from '../../evaluation/live-model-tier';
import { readLiveModelConfig } from '../../evaluation/live-model-config';

const pass: VariantRun = { passed: true };
const assertionFail: VariantRun = {
  passed: false,
  failure: { kind: 'assertion', stepOrder: 3, message: 'element not visible' },
};
const executionFail: VariantRun = {
  passed: false,
  failure: { kind: 'execution', stepOrder: 1, message: 'element not found' },
};

const rec = (scenarioId: string, outcome: SampleOutcome, sample = 0): SampleRecord => ({
  scenarioId,
  sample,
  outcome,
  stepCount: outcome === 'unparseable' || outcome === 'errored' || outcome === 'not-run' ? 0 : 4,
  detail: `${outcome} detail`,
});

const USAGE = { calls: 4, estimatedUsd: 0.0123, pricingUnknown: false, budgetUsd: 2, budgetExhausted: false };

describe('classifying one plan run on both variants', () => {
  it.each([
    ['passes both', pass, pass, 'missed'],
    ['passes correct, fails broken on an assertion', pass, assertionFail, 'detected'],
    ['passes correct, cannot run on broken', pass, executionFail, 'detected'],
    ['fails an assertion on correct', assertionFail, assertionFail, 'false-positive'],
    ['fails an assertion on correct only', assertionFail, pass, 'false-positive'],
    ['cannot run on correct', executionFail, assertionFail, 'not-executable'],
  ])('given_a_plan_that_%s_then_it_is_%s', (_n, correct, broken, expected) => {
    expect(classifyRuns(correct, broken)).toBe(expected);
  });
});

describe('tallying outcomes', () => {
  const records = [
    rec('a', 'detected'),
    rec('a', 'missed', 1),
    rec('b', 'false-positive'),
    rec('b', 'not-executable', 1),
    rec('c', 'unparseable'),
    rec('c', 'errored', 1),
    rec('d', 'not-run'),
  ];

  it('given_mixed_outcomes_then_each_count_carries_through', () => {
    expect(tally(records)).toMatchObject({
      detected: 1,
      missed: 1,
      falsePositives: 1,
      notExecutable: 1,
      unparseable: 1,
      errored: 1,
      notRun: 1,
    });
  });

  it('given_samples_never_started_then_they_are_not_counted_as_attempted', () => {
    expect(tally(records).attempted).toBe(6);
  });

  // Executable means "reached an assertion verdict on the working app": a false
  // positive qualifies (an assertion ran and was wrong), an unrunnable plan does not.
  it('given_mixed_outcomes_then_executable_counts_only_plans_that_reached_a_verdict', () => {
    expect(tally(records).executable).toBe(3);
  });

  it('given_per_scenario_aggregation_then_totals_equal_the_sum_of_scenarios', () => {
    const r = aggregate(records, 8, USAGE);
    const sum = r.perScenario.reduce((n, s) => n + s.attempted, 0);

    expect(sum).toBe(r.totals.attempted);
    expect(r.planned).toBe(8);
  });
});

describe('rates and gates never overstate', () => {
  it('given_a_zero_denominator_then_the_rate_is_absent_not_zero_or_hundred', () => {
    expect(rate(0, 0)).toBeUndefined();
  });

  it('given_a_fraction_then_the_rate_is_rounded_to_a_whole_percent', () => {
    expect(rate(1, 3)).toBe(33);
  });

  it('given_no_executable_plans_then_the_false_positive_gate_is_not_evaluable_rather_than_pass', () => {
    expect(falsePositiveGate(tally([rec('a', 'errored'), rec('a', 'unparseable', 1)]))).toBe('not-evaluable');
  });

  it('given_one_false_positive_among_many_detections_then_the_gate_fails', () => {
    const records = [rec('a', 'detected'), rec('a', 'detected', 1), rec('b', 'false-positive')];

    expect(falsePositiveGate(tally(records))).toBe('fail');
  });

  it('given_only_detections_and_misses_then_the_gate_passes', () => {
    expect(falsePositiveGate(tally([rec('a', 'detected'), rec('a', 'missed', 1)]))).toBe('pass');
  });
});

describe('the rendered report', () => {
  const results = aggregate(
    [rec('save-persists', 'detected'), rec('save-persists', 'false-positive', 1), rec('api', 'errored')],
    6,
    USAGE
  );
  const text = formatResults(results).join('\n');

  it('given_counts_then_each_is_printed_with_its_denominator', () => {
    expect(text).toMatch(/Seeded defect detected \| 1 \| 1 executable plans/);
    expect(text).toMatch(/False positives \| 1 \| 2 executable plans/);
    expect(text).toMatch(/Plans attempted \| 3 \| 6 planned samples/);
  });

  it('given_a_false_positive_then_the_gate_reads_fail', () => {
    expect(text).toMatch(/zero false positives: \*\*FAIL\*\* \(1 of 2\)/);
  });

  it('given_a_false_positive_or_error_then_it_is_listed_under_needs_attention', () => {
    expect(text).toMatch(/Needs attention/);
    expect(text).toMatch(/save-persists. sample 1: false-positive/);
    expect(text).toMatch(/api. sample 0: errored/);
  });

  it('given_usage_then_cost_and_calls_are_reported', () => {
    expect(text).toMatch(/4 call\(s\), ~\$0\.0123, cap \$2\.00/);
  });

  it('given_unknown_pricing_then_no_dollar_figure_is_presented_as_a_cost', () => {
    const unknown = formatResults(aggregate([rec('a', 'detected')], 1, { ...USAGE, pricingUnknown: true })).join('\n');

    expect(unknown).toMatch(/cost unknown/);
    expect(unknown).not.toMatch(/~\$/);
  });

  it('given_a_reached_cap_then_the_run_is_labelled_partial', () => {
    const partial = formatResults(aggregate([rec('a', 'not-run')], 3, { ...USAGE, budgetExhausted: true })).join('\n');

    expect(partial).toMatch(/cap reached, run is partial/);
  });

  it('given_no_executable_runs_then_the_gate_does_not_claim_a_pass', () => {
    const none = formatResults(aggregate([rec('a', 'errored')], 1, USAGE)).join('\n');

    expect(none).toMatch(/NOT EVALUABLE/);
    expect(none).not.toMatch(/zero false positives: PASS/);
  });

  it('given_results_in_a_full_report_then_provenance_and_results_are_both_present', () => {
    const plan = planLiveModelRun({
      apiKey: 'k',
      model: 'm-1',
      temperature: 0,
      provider: 'openai',
      promptVersions: { testPlanning: '1.5.0' },
      sampleSize: 3,
    });
    if (plan.skipped) throw new Error('expected a runnable plan');

    const full = formatLiveModel({ ...plan, results });

    expect(full).toMatch(/Model m-1 · temperature 0 · provider openai · 3 sample\(s\)/);
    expect(full).toContain('testPlanning@1.5.0');
    expect(full).toMatch(/## Totals/);
  });

  it('given_a_report_without_results_then_it_says_it_is_a_plan_not_a_measurement', () => {
    const plan = planLiveModelRun({
      apiKey: 'k',
      model: 'm',
      temperature: 0,
      promptVersions: { testPlanning: '1' },
      sampleSize: 1,
    });

    expect(formatLiveModel(plan)).toMatch(/plan, not a measurement/);
  });
});

describe('environment configuration', () => {
  it('given_an_empty_environment_then_credentials_are_missing_and_the_tier_would_skip', () => {
    const cfg = readLiveModelConfig({});

    expect(cfg.credentials.apiKey).toBeUndefined();
    expect(planLiveModelRun(cfg.credentials).skipped).toBe(true);
  });

  it('given_only_a_key_and_model_then_defaults_are_openai_temperature_zero_three_samples', () => {
    const cfg = readLiveModelConfig({ PATHFINDER_EVAL_API_KEY: 'k', PATHFINDER_EVAL_MODEL: 'm' });

    expect(cfg.provider).toBe('openai');
    expect(cfg.credentials).toMatchObject({ temperature: 0, sampleSize: 3 });
    expect(cfg.credentials.promptVersions).toHaveProperty('testPlanning');
    expect(planLiveModelRun(cfg.credentials).skipped).toBe(false);
  });

  it('given_an_unparseable_temperature_then_the_tier_skips_instead_of_assuming_zero', () => {
    const cfg = readLiveModelConfig({
      PATHFINDER_EVAL_API_KEY: 'k',
      PATHFINDER_EVAL_MODEL: 'm',
      PATHFINDER_EVAL_TEMPERATURE: 'warm',
    });

    expect(planLiveModelRun(cfg.credentials).skipped).toBe(true);
  });

  it('given_a_fractional_sample_count_then_the_tier_skips', () => {
    const cfg = readLiveModelConfig({
      PATHFINDER_EVAL_API_KEY: 'k',
      PATHFINDER_EVAL_MODEL: 'm',
      PATHFINDER_EVAL_SAMPLES: '2.5',
    });

    expect(planLiveModelRun(cfg.credentials).skipped).toBe(true);
  });

  it('given_an_unknown_provider_then_it_throws_rather_than_defaulting', () => {
    expect(() => readLiveModelConfig({ PATHFINDER_EVAL_PROVIDER: 'openia' })).toThrow(/not one of/);
  });

  it.each(['0', '-1', 'abc'])('given_a_spend_cap_of_%s_then_it_throws', (cap) => {
    expect(() => readLiveModelConfig({ PATHFINDER_EVAL_MAX_USD: cap })).toThrow(/positive/);
  });
});
