/**
 * Assertions written from what an action was observed to do.
 *
 * Interactive planning executes each step, so after a submit it can see the
 * outcome on four channels: the app's own message, the typed value turning up
 * in the page, the write request and its status, and the URL. Those are what a
 * test of "create a project" should check. Without them, generated tests ended
 * on "the Save button is visible", which is true whether or not anything saved.
 *
 * Everything here is deterministic and costs no tokens. Nothing is asserted
 * that was not seen to happen.
 */
import type { ExecutionStep } from '../../storage/schemas';
import type { StateDiff, StateSnapshot } from '../analysis/state-diff';

const MAX_MESSAGES = 2;
const MAX_VALUES = 2;
const MIN_VALUE_LENGTH = 3;
const MAX_TEXT_EXPECTED = 120;
const SECRET_HINT = /pass(word|code)?|secret|token|otp|pin\b|cvv|card/i;
/** Asserts that only restate "the element I just used is still there". */
const PRESENCE_ASSERTS = new Set(['visible', 'exists', 'enabled']);
const ACTED_ON = new Set(['click', 'double_click', 'type', 'select', 'check', 'uncheck', 'clear']);

export interface OutcomeInput {
  /** The step that was just executed. */
  step: ExecutionStep;
  before: StateSnapshot;
  after: StateSnapshot;
  diff: StateDiff;
  /** Steps already in the plan, used to find the values that were typed. */
  priorSteps: readonly ExecutionStep[];
}

function assertStep(fields: Partial<ExecutionStep> & { description: string }): ExecutionStep {
  return { order: 0, action: 'assert', ...fields };
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split('?')[0];
  }
}

/** Values typed earlier that are safe to assert on (never credentials). */
function typedValues(steps: readonly ExecutionStep[]): string[] {
  const values: string[] = [];
  for (const s of steps) {
    if (s.action !== 'type' || !s.value) continue;
    if (SECRET_HINT.test(`${s.description} ${s.selector ?? ''}`)) continue;
    const v = s.value.trim();
    if (v.length >= MIN_VALUE_LENGTH && !v.includes('{{')) values.push(v);
  }
  return [...new Set(values)];
}

/**
 * Assertions for the observed outcome of `step`. Empty when the step is not an
 * action whose effect is worth asserting, or when nothing observable happened.
 */
export function observedOutcomeAssertions(input: OutcomeInput): ExecutionStep[] {
  const { step, before, after, diff, priorSteps } = input;
  if (step.action !== 'click' && step.action !== 'press_key') return [];
  if (diff.inert) return [];
  // A write the server rejected is a failure, whatever the page goes on to say.
  // Recording "Settings saved" as the expected outcome of a 500 would turn the
  // bug into the test's definition of success.
  if (diff.mutatingRequests.some((r) => r.status >= 400)) return [];

  const out: ExecutionStep[] = [];

  // Network: the one channel a banner cannot fake.
  const write = diff.mutatingRequests.find((r) => r.status >= 200 && r.status < 300);
  if (write) {
    out.push(assertStep({
      assertType: 'api_status',
      assertExpected: `${write.method.toUpperCase()} ${pathOf(write.url)} 2xx`,
      description: `${write.method.toUpperCase()} ${pathOf(write.url)} succeeds [observed]`,
    }));
  }

  // The app's own account of what happened.
  for (const message of diff.newMessages.slice(0, MAX_MESSAGES)) {
    out.push(assertStep({
      selector: 'body',
      assertType: 'text',
      assertExpected: message.slice(0, MAX_TEXT_EXPECTED),
      description: `The page reports "${message.slice(0, 60)}" [observed]`,
    }));
  }

  // What the user entered now shows in the page (a new row, a renamed heading).
  // Checked against text outside form fields: a value still sitting in its own
  // input is not an outcome.
  const beforeText = before.dom.text.toLowerCase();
  const afterText = after.dom.text.toLowerCase();
  let valuesAdded = 0;
  for (const value of typedValues(priorSteps)) {
    if (valuesAdded >= MAX_VALUES) break;
    const needle = value.toLowerCase();
    if (afterText.includes(needle) && !beforeText.includes(needle)) {
      out.push(assertStep({
        selector: 'body',
        assertType: 'text',
        assertExpected: value,
        description: `"${value.slice(0, 60)}" appears on the page after the action [observed]`,
      }));
      valuesAdded++;
    }
  }

  if (diff.navigated) {
    out.push(assertStep({
      assertType: 'url',
      assertExpected: pathOf(diff.urlAfter),
      description: `The app moves to ${pathOf(diff.urlAfter)} [observed]`,
    }));
  }

  return out;
}

/**
 * Remove assertions that only confirm an element the plan already acted on is
 * present. They cannot fail for any reason the test is about, and they crowd
 * out the real check by making a plan look asserted.
 */
export function dropPresenceOnlyAssertions(steps: readonly ExecutionStep[]): ExecutionStep[] {
  const actedOn = new Set<string>();
  const out: ExecutionStep[] = [];
  for (const step of steps) {
    if (ACTED_ON.has(step.action) && step.selector) actedOn.add(step.selector);
    const presenceOnly =
      step.action === 'assert' &&
      PRESENCE_ASSERTS.has(step.assertType ?? '') &&
      step.selector !== undefined &&
      actedOn.has(step.selector);
    if (!presenceOnly) out.push(step);
  }
  return out.map((s, i) => ({ ...s, order: i + 1 }));
}
