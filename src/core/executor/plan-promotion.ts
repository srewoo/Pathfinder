/**
 * Promote a passing run's plan to the test's saved preplan.
 *
 * AI-generated tests carried step prose and captured locators but no executable
 * plan, so every run re-derived one through the LLM and the plan cache kept it
 * for 30 minutes at most. A plan that just passed on the live app is the most
 * trustworthy script the test will ever have; saving it means the next run
 * replays exact steps and selectors, and only goes back to the LLM if they
 * break (the planner's attempt-2 fresh plan, which is then promoted in turn).
 */
import type { ExecutionStep, StepResult, TestCase } from '../../storage/schemas';
import { simpleHash } from '../../utils/hash';

/**
 * Identity of what the test says it does. A preplan promoted from a run is only
 * replayed while this still matches: once someone edits the steps, the saved
 * script describes a different test.
 */
export function stepsSignature(tc: Pick<TestCase, 'steps' | 'stepLocators'>): string {
  return simpleHash(JSON.stringify([tc.steps ?? [], tc.stepLocators ?? []]));
}

/** Is a run-promoted preplan still valid for the test as it reads now? */
export function isPreplanCurrent(tc: TestCase): boolean {
  if (!tc.preplan?.length) return false;
  // Exploration-built preplans carry no signature; they are always current.
  if (!tc.preplanStepsSignature) return true;
  return tc.preplanStepsSignature === stepsSignature(tc);
}

export interface PromotionContext {
  /** The plan as planned — before origin rewriting, so stored URLs stay canonical. */
  planSteps: readonly ExecutionStep[];
  stepResults: readonly StepResult[];
  /** A data-driven run binds one row's values; saving it would pin that row. */
  dataRowIndex?: number;
  /**
   * Outcome assertions the run wrote after a submit that had no check. Unlike
   * suggested auto-assertions these are saved: they are what the submit was
   * observed to do, and replaying them is how a later regression is caught.
   */
  observedAssertions?: readonly ExecutionStep[];
}

/**
 * The preplan to save, or null when this run should not become the test's script.
 *
 * Every planned step must have run and passed. Healed selectors replace the
 * planned ones, so the saved script starts from what actually worked. Steps the
 * run added (auto-assertions at fractional orders) are not part of the plan and
 * are left out: they were generated on the fly and are re-suggested each run.
 */
export function buildPromotedPreplan(ctx: PromotionContext): ExecutionStep[] | null {
  if (ctx.dataRowIndex !== undefined) return null;
  if (ctx.planSteps.length === 0) return null;

  // Results are matched to planned steps by order; a plan that repeats an
  // order cannot be matched reliably, so it is not promoted.
  if (new Set(ctx.planSteps.map((s) => s.order)).size !== ctx.planSteps.length) return null;

  const byOrder = new Map<number, StepResult>();
  for (const r of ctx.stepResults) byOrder.set(r.step.order, r);

  const promoted: ExecutionStep[] = [];
  for (const planned of ctx.planSteps) {
    const ran = byOrder.get(planned.order);
    if (!ran || ran.status !== 'passed') return null;
    const healed = ran.healingAttempt?.success ? ran.healingAttempt.healedSelector : undefined;
    const step: ExecutionStep = structuredClone(planned);
    if (healed) step.selector = healed;
    promoted.push(step);
  }
  const taken = new Set(promoted.map((s) => s.order));
  for (const observed of ctx.observedAssertions ?? []) {
    if (taken.has(observed.order)) continue;
    taken.add(observed.order);
    promoted.push(structuredClone(observed));
  }
  return promoted.sort((a, b) => a.order - b.order);
}

/**
 * Fields to merge into the test case, or null when nothing would change (the
 * run replayed the saved preplan unmodified).
 */
export function promotionUpdate(
  tc: TestCase,
  promoted: readonly ExecutionStep[] | null,
  now: Date = new Date()
): Pick<TestCase, 'preplan' | 'preplanSource' | 'preplanStepsSignature' | 'preplanPromotedAt'> | null {
  if (!promoted) return null;
  if (tc.preplan && JSON.stringify(tc.preplan) === JSON.stringify(promoted)) return null;
  return {
    preplan: [...promoted],
    preplanSource: 'run',
    preplanStepsSignature: stepsSignature(tc),
    preplanPromotedAt: now.toISOString(),
  };
}
