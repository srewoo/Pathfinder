/**
 * Orchestrates the live-model tier: generate, run on both variants, score.
 *
 * Everything that touches the outside world is injected — the AI client, the
 * usage reader, the driver factory — so the whole loop can be exercised with a
 * scripted client and no network. `live-model.test.ts` is the only place real
 * credentials and the real client are wired in.
 */
import { resolve } from 'node:path';
import type { AIClientInterface } from '../../src/core/ai/ai-client';
import { BudgetExceededError } from '../../src/core/budget/budget-guard';
import { JsdomDriver } from './jsdom-driver';
import { generatePlan, FIXTURE_ROOT, type GenerationSettings } from './live-model-generate';
import {
  aggregate,
  classifyRuns,
  type LiveModelResults,
  type SampleRecord,
  type VariantRun,
} from './live-model-scoring';
import { runPlan } from './live-model-steps';
import type { Scenario } from './scenarios';
import type { ExecutionStep } from '../../src/storage/schemas';

export interface UsageReading {
  calls: number;
  estimatedUsd: number;
  pricingUnknown: boolean;
}

export type DriverMaker = (variant: 'correct' | 'broken', scenario: Scenario) => JsdomDriver;

export interface LiveModelRunDeps {
  client: AIClientInterface;
  scenarios: readonly Scenario[];
  sampleSize: number;
  settings: GenerationSettings;
  readUsage: () => UsageReading;
  /** USD ceiling. The runner stops starting samples once it is reached. */
  budgetUsd: number | null;
  makeDriver?: DriverMaker;
}

export const defaultDriverMaker: DriverMaker = (variant, scenario) =>
  new JsdomDriver({
    resolvePage: (page) => resolve(FIXTURE_ROOT, variant, page),
    respondTo: scenario.respondTo,
    defaultTimeoutMs: 1500,
  });

/** Run one plan on one variant with a fresh page, always closing the driver. */
async function runOnVariant(
  make: DriverMaker,
  variant: 'correct' | 'broken',
  scenario: Scenario,
  steps: readonly ExecutionStep[]
): Promise<VariantRun> {
  const driver = make(variant, scenario);
  try {
    // The product has the tab on the page already; the plan starts from there.
    await driver.navigate(scenario.page);
    return await runPlan(driver, steps);
  } finally {
    await driver.close().catch(() => undefined);
  }
}

async function runSample(
  deps: LiveModelRunDeps,
  scenario: Scenario,
  sample: number
): Promise<SampleRecord> {
  const base = { scenarioId: scenario.id, sample };
  try {
    const { steps } = await generatePlan(deps.client, scenario, deps.settings);
    if (steps.length === 0) {
      return { ...base, outcome: 'unparseable', stepCount: 0, detail: 'the reply held no usable steps' };
    }
    const make = deps.makeDriver ?? defaultDriverMaker;
    // Correct first, as the other tiers do, so a false positive is recorded even
    // if the broken run then misbehaves.
    const correct = await runOnVariant(make, 'correct', scenario, steps);
    const broken = await runOnVariant(make, 'broken', scenario, steps);
    const outcome = classifyRuns(correct, broken);
    const f = correct.failure ?? broken.failure;
    return {
      ...base,
      outcome,
      stepCount: steps.length,
      correct,
      broken,
      detail: f ? `step ${f.stepOrder} (${f.kind}): ${f.message}` : 'passed on both variants',
    };
  } catch (err) {
    if (err instanceof BudgetExceededError) throw err;
    // A provider or harness failure leaves no plan to judge. It is recorded as
    // errored — never as a detection and never silently dropped.
    return {
      ...base,
      outcome: 'errored',
      stepCount: 0,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

function notRun(scenarioId: string, sample: number): SampleRecord {
  return { scenarioId, sample, outcome: 'not-run', stepCount: 0, detail: 'spend cap reached' };
}

/** Execute the whole tier and score it. */
export async function runLiveModel(deps: LiveModelRunDeps): Promise<LiveModelResults> {
  const records: SampleRecord[] = [];
  let exhausted = false;

  for (const scenario of deps.scenarios) {
    for (let sample = 0; sample < deps.sampleSize; sample++) {
      const over = deps.budgetUsd !== null && deps.readUsage().estimatedUsd >= deps.budgetUsd;
      if (exhausted || over) {
        exhausted = true;
        records.push(notRun(scenario.id, sample));
        continue;
      }
      try {
        records.push(await runSample(deps, scenario, sample));
      } catch (err) {
        if (!(err instanceof BudgetExceededError)) throw err;
        exhausted = true;
        records.push(notRun(scenario.id, sample));
      }
    }
  }

  const usage = deps.readUsage();
  return aggregate(records, deps.scenarios.length * deps.sampleSize, {
    ...usage,
    budgetUsd: deps.budgetUsd,
    budgetExhausted: exhausted,
  });
}
