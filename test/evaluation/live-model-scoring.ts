/**
 * Scoring for the live-model tier — pure functions, no model, no driver.
 *
 * ## The design that makes the numbers mean something
 *
 * One model-generated plan is executed against **both** variants of the fixture.
 * That pairing is deliberate: if two independent generations were run, one per
 * variant, a "detection" could just be the model writing a different test the
 * second time. With one plan on both sides, a difference in result is caused by
 * the application and nothing else.
 *
 * It also fixes what each outcome can honestly be called:
 *
 *  - The plan fails with a **step error** (selector not found, not actionable)
 *    on `correct` → the model wrote something that cannot run. That is a
 *    generation failure, not a verdict about the app, and it is excluded from
 *    both the detection and the false-positive denominators.
 *  - The plan fails an **assertion** on `correct` → it asserted something the
 *    working app does not do. That is a false positive: always wrong, never
 *    offset by recall.
 *  - The plan passes on `correct`, then fails on `broken` → detected. Because it
 *    passed on `correct`, the failure can only come from the seeded defect.
 *  - The plan passes on both → missed.
 */

export type FailureKind = 'assertion' | 'execution';

/** What happened when one plan ran against one variant. */
export interface VariantRun {
  passed: boolean;
  /** Present when `passed` is false. */
  failure?: { kind: FailureKind; stepOrder: number; message: string };
}

export type SampleOutcome =
  | 'detected'
  | 'missed'
  | 'false-positive'
  /** Parsed, but could not run to completion on the working app. */
  | 'not-executable'
  /** The model's reply had no usable steps. */
  | 'unparseable'
  /** The call or the harness failed — no plan to judge. Never a success. */
  | 'errored'
  /** Not attempted because the spend cap was reached first. */
  | 'not-run';

export interface SampleRecord {
  scenarioId: string;
  sample: number;
  outcome: SampleOutcome;
  stepCount: number;
  correct?: VariantRun;
  broken?: VariantRun;
  /** Why, in words, for the report. */
  detail: string;
}

/** Decide the outcome of a plan that parsed and was run on both variants. */
export function classifyRuns(correct: VariantRun, broken: VariantRun): SampleOutcome {
  if (!correct.passed) {
    return correct.failure?.kind === 'assertion' ? 'false-positive' : 'not-executable';
  }
  return broken.passed ? 'missed' : 'detected';
}

export interface Tally {
  attempted: number;
  /** Parsed, ran on the working app, and reached an assertion verdict. */
  executable: number;
  detected: number;
  missed: number;
  falsePositives: number;
  notExecutable: number;
  unparseable: number;
  errored: number;
  notRun: number;
}

const EMPTY: Tally = {
  attempted: 0,
  executable: 0,
  detected: 0,
  missed: 0,
  falsePositives: 0,
  notExecutable: 0,
  unparseable: 0,
  errored: 0,
  notRun: 0,
};

export function tally(records: readonly SampleRecord[]): Tally {
  const t = { ...EMPTY };
  for (const r of records) {
    switch (r.outcome) {
      case 'detected':
        t.detected++;
        break;
      case 'missed':
        t.missed++;
        break;
      case 'false-positive':
        t.falsePositives++;
        break;
      case 'not-executable':
        t.notExecutable++;
        break;
      case 'unparseable':
        t.unparseable++;
        break;
      case 'errored':
        t.errored++;
        break;
      case 'not-run':
        t.notRun++;
        break;
    }
  }
  t.attempted = records.length - t.notRun;
  t.executable = t.detected + t.missed + t.falsePositives;
  return t;
}

/** Whole-number percentage, or undefined when there is nothing to divide by. */
export function rate(numerator: number, denominator: number): number | undefined {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : undefined;
}

export interface ScenarioTally extends Tally {
  scenarioId: string;
}

export type GateStatus = 'pass' | 'fail' | 'not-evaluable';

export interface LiveModelResults {
  records: SampleRecord[];
  totals: Tally;
  perScenario: ScenarioTally[];
  /** Samples that were planned: scenarios x sample size. */
  planned: number;
  usage: {
    calls: number;
    estimatedUsd: number;
    /** True when no published price exists, so `estimatedUsd` is not a real cost. */
    pricingUnknown: boolean;
    /** The cap this run enforced; null when none could be. */
    budgetUsd: number | null;
    budgetExhausted: boolean;
  };
  /** Zero false positives, the one gate this tier has. */
  falsePositiveGate: GateStatus;
}

export function falsePositiveGate(totals: Tally): GateStatus {
  // A gate with no executable runs behind it has measured nothing; calling that
  // "pass" is the quiet failure this tier exists to prevent.
  if (totals.executable === 0) return 'not-evaluable';
  return totals.falsePositives === 0 ? 'pass' : 'fail';
}

export function aggregate(
  records: readonly SampleRecord[],
  planned: number,
  usage: LiveModelResults['usage']
): LiveModelResults {
  const ids = [...new Set(records.map((r) => r.scenarioId))];
  const totals = tally(records);
  return {
    records: [...records],
    totals,
    planned,
    usage,
    perScenario: ids.map((scenarioId) => ({
      scenarioId,
      ...tally(records.filter((r) => r.scenarioId === scenarioId)),
    })),
    falsePositiveGate: falsePositiveGate(totals),
  };
}
