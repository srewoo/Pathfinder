/**
 * Findings about the integrity of a run itself, as opposed to the application.
 *
 * A step can "pass" while the run that contained it proved nothing: Pathfinder
 * refused the request the step was supposed to cause, or the plan stopped before
 * reaching the goal. Both used to read as PASS. They are reported as high-severity
 * findings so the existing verdict path turns the result into NEEDS_REVIEW with
 * the reason attached.
 */
import type { ExecutionStep, TestResult } from '../../storage/schemas';
import { isSubmitStep } from './execution-decisions';
import type { LedgerEntry } from '../safety/mutation-ledger';
import { stripQuery } from '../safety/mutation-ledger';

export type RunFinding = NonNullable<TestResult['oracleFindings']>[number];

const MAX_LISTED_ENDPOINTS = 5;

/** One finding per refusal rule, naming the distinct endpoints refused. */
export function blockedRequestFindings(
  refused: readonly LedgerEntry[],
  allowMutations: boolean
): RunFinding[] {
  const findings: RunFinding[] = [];
  const byMethod = distinctEndpoints(refused.filter((e) => e.rule === 'method'));
  const byOrigin = distinctEndpoints(refused.filter((e) => e.rule === 'origin' && isMutating(e.method)));

  if (byMethod.length > 0) {
    findings.push({
      kind: 'write-blocked',
      severity: 'high',
      message: allowMutations
        ? `Pathfinder refused ${byMethod.length} write request(s) during this test, so what it verified is incomplete.`
        : `Pathfinder blocked ${byMethod.length} write request(s) because this run was read-only. ` +
          `The app never received them, so a "saved" or "created" outcome was not actually tested. ` +
          `Turn on "Allow tests to write to the app" (Tests tab) and run again against a test environment.`,
      evidence: listEndpoints(byMethod),
    });
  }
  if (byOrigin.length > 0) {
    findings.push({
      kind: 'write-blocked-origin',
      severity: 'high',
      message:
        `Pathfinder refused ${byOrigin.length} write request(s) to an origin outside this test's app. ` +
        `If the app legitimately saves through that origin, grant it and run again.`,
      evidence: listEndpoints(byOrigin),
    });
  }
  return findings;
}

/** A plan that stopped before its goal ran fewer steps than the test describes. */
export function incompletePlanFinding(reason: string | undefined): RunFinding | undefined {
  if (!reason) return undefined;
  return {
    kind: 'plan-incomplete',
    severity: 'high',
    message:
      'The planner stopped before reaching the goal of this test, so only the first part of it ran. ' +
      'The steps that ran passed; the outcome the test is named for was not checked.',
    evidence: reason,
  };
}

/**
 * A check the planner proposed that did not hold. Low severity: the observed
 * outcome was asserted and passed, so the verdict stands, but a person may know
 * that the expectation was right and the app is wrong.
 */
export function unverifiedExpectationFinding(expectation: string | undefined): RunFinding | undefined {
  if (!expectation) return undefined;
  return {
    kind: 'expectation-left-out',
    severity: 'low',
    message: 'One check the planner proposed did not hold on the page and was left out of the test.',
    evidence: expectation,
  };
}

/**
 * A plan that submits something and then asserts nothing has not tested the
 * submit. It ran without error, which is a weaker claim than "it worked".
 */
export function uncheckedOutcomeFinding(steps: readonly ExecutionStep[] | undefined): RunFinding | undefined {
  if (!steps || steps.length === 0) return undefined;
  let lastSubmit = -1;
  steps.forEach((s, i) => {
    if ((s.action === 'click' || s.action === 'press_key') && isSubmitStep(s)) lastSubmit = i;
  });
  if (lastSubmit === -1) return undefined;
  if (steps.slice(lastSubmit + 1).some((s) => s.action === 'assert')) return undefined;
  return {
    kind: 'outcome-unchecked',
    severity: 'high',
    message:
      'This test submits a change and then checks nothing, so it would pass whether or not the change worked. ' +
      'Add a step that verifies the result (the confirmation message, the new row, or the saved value).',
    evidence: `No assertion follows step ${steps[lastSubmit].order}: "${steps[lastSubmit].description}"`,
    stepOrder: steps[lastSubmit].order,
  };
}

function isMutating(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

function distinctEndpoints(entries: readonly LedgerEntry[]): string[] {
  const seen = new Set<string>();
  for (const e of entries) seen.add(`${e.method.toUpperCase()} ${stripQuery(e.url)}`);
  return [...seen].sort();
}

function listEndpoints(endpoints: readonly string[]): string {
  const shown = endpoints.slice(0, MAX_LISTED_ENDPOINTS).join(', ');
  const more = endpoints.length - MAX_LISTED_ENDPOINTS;
  return more > 0 ? `${shown} (+${more} more)` : shown;
}
