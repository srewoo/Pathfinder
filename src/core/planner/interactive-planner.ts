/**
 * Interactive Test Planner (Chrome Extension)
 *
 * Instead of generating all steps at once from a single DOM snapshot (single-shot),
 * this planner walks the app step-by-step — executing each action and observing the
 * ACTUAL resulting page state before deciding the next action.
 *
 * Executes via the CDP driver (fix.md §3) — one execution substrate.
 * The generated step list is then replayed by the normal test-executor with healing.
 */

import { dropPresenceOnlyAssertions, observedOutcomeAssertions } from './observed-outcome';
import type { AIClientInterface } from '../ai/ai-client';
import type { ExecutionStep, PageSnapshot } from '../../storage/schemas';
import { getPageSnapshot } from '../explorer/page-scanner';
import { executeStep as executeStepViaPort } from '../step-executor';
import { serializeCompressedDOM } from '../../utils/dom-compress';
import { PROMPTS } from '../ai/prompt-templates';
import { createLogger } from '../../utils/logger';
import { captureState, diffState, type StateSnapshot } from '../analysis/state-diff';
import { deriveDocGroundedAssertions } from './doc-grounded-oracle';
import { driverForTab } from '../step-executor';
import { buildElementIndex, serializeElementIndex, type IndexedElement } from './element-index';
import { parseNextAction, resolveTarget, buildStep, unusableStepReason } from './next-action';

const log = createLogger('interactive-planner');
const DEFAULT_MAX_STEPS = 20;

/** Max times the same action+selector can repeat before we detect a loop. */
const MAX_ACTION_REPEATS = 2;

export interface InteractivePlanOptions {
  /**
   * Show the model a numbered element list and have it answer with `[n]`
   * instead of a CSS selector. Settings.indexedElementSelection; default off.
   */
  indexedElements?: boolean;
  /**
   * Product documentation relevant to the goal (Knowledge base). Reference
   * only: it informs expected outcomes and field values, never which page
   * elements exist — those come from the live snapshot.
   */
  knowledgeContext?: string;
}

export interface InteractivePlanResult {
  steps: ExecutionStep[];
  goalAchieved: boolean;
  stepsExecuted: number;
  failureReason?: string;
  /**
   * A check the model proposed that did not hold, left out of the plan because
   * the outcome had already been observed and asserted.
   */
  unverifiedExpectation?: string;
  /** Which element-selection strategy produced this plan. */
  elementSelection: 'selector' | 'index';
  /** Replies whose element reference could not be resolved (indexed mode only). */
  indexMisses: number;
  /** Replies refused as unverifiable or unrunnable (e.g. `assert visible body`), any mode. */
  rejectedSteps: number;
}

/** What the model sees for one iteration, and how to resolve its reply. */
interface PageView {
  url: string;
  context: string;
  /** Present only in indexed mode. */
  elementIndex?: IndexedElement[];
}

type StepRequest =
  | { kind: 'error'; reason: string }
  | { kind: 'done'; step?: ExecutionStep }
  | { kind: 'miss'; reason: 'index' | 'rejected'; description: string; hint: string }
  | { kind: 'step'; step: ExecutionStep; failureHint: string };

/**
 * Walk the app step-by-step to produce a verified execution plan.
 *
 * @param tabId     - The locked Chrome tab running the app.
 * @param goal      - Human-readable test goal (title + description).
 * @param aiClient  - AI client for per-step decisions.
 * @param maxSteps  - Safety cap on iterations.
 * @param options   - Element-selection strategy.
 */
export async function interactivePlan(
  tabId: number,
  goal: string,
  aiClient: AIClientInterface,
  maxSteps = DEFAULT_MAX_STEPS,
  options: InteractivePlanOptions = {}
): Promise<InteractivePlanResult> {
  const indexed = options.indexedElements === true;
  const completedSteps: ExecutionStep[] = [];
  let goalAchieved = false;
  let failureReason: string | undefined;
  let unverifiedExpectation: string | undefined;
  let indexMisses = 0;
  let rejectedSteps = 0;
  const countMiss = (reason: 'index' | 'rejected') => (reason === 'index' ? indexMisses++ : rejectedSteps++);
  /** Track action signatures to detect loops (e.g. click:Rooms → click:New design → click:Rooms…) */
  const actionHistory: string[] = [];

  log.info(`Interactive planning for: "${goal.slice(0, 80)}" (selection=${indexed ? 'index' : 'selector'})`);

  for (let iteration = 0; iteration < maxSteps; iteration++) {
    const snapshot = await getPageSnapshot(tabId).catch(() => null);
    const view = buildPageView(snapshot, indexed);
    const stepsSoFar = describeSteps(completedSteps);
    const ask = (hint: string | undefined, temperature: number) =>
      requestStep(aiClient, goal, view, stepsSoFar, completedSteps.length + 1, hint, temperature, options.knowledgeContext);

    const first = await ask(undefined, 0.1);

    if (first.kind === 'error') {
      log.warn(`Interactive planner stopped at iteration ${iteration + 1}: ${first.reason}`);
      failureReason = first.reason;
      break;
    }

    // AI signals the goal is complete
    if (first.kind === 'done') {
      goalAchieved = true;
      if (first.step) completedSteps.push(first.step);
      log.info(`Interactive planning complete after ${completedSteps.length} steps (goal achieved)`);
      break;
    }

    let retryHint: string;
    let stuckOn: string;

    if (first.kind === 'step') {
      const step = first.step;

      // ── Loop detection: catch repeating action cycles ──────────────────
      const loop = detectLoop(actionHistory, step, completedSteps);
      if (loop) {
        failureReason = loop;
        log.warn(`Interactive planning stopping: ${failureReason}`);
        break;
      }

      log.info(`Step ${step.order}: [${step.action}] ${step.description.slice(0, 60)}`);
      if (await executeAndRecord(tabId, step, view.url, completedSteps, aiClient)) continue;

      log.warn(`Step ${step.order} failed, requesting alternative`);
      retryHint = first.failureHint;
      stuckOn = `Stuck at step ${step.order}: "${step.description}"`;
    } else {
      countMiss(first.reason);
      log.warn(`Reply refused at step ${completedSteps.length + 1}: ${first.hint}`);
      retryHint = first.hint;
      stuckOn = `Stuck at step ${completedSteps.length + 1}: "${first.description}"`;
    }

    // Give the AI one retry with failure context
    const retry = await ask(retryHint, 0.2);
    if (retry.kind === 'miss') countMiss(retry.reason);
    if (retry.kind === 'step' && (await executeStep(tabId, retry.step))) {
      log.info(`Retry succeeded with alternative selector: ${retry.step.selector}`);
      completedSteps.push(retry.step);
      await delay(300);
      continue;
    }

    // Stuck on a check the model proposed, after the outcome was already
    // observed and asserted. Every action ran; what failed is the model's guess
    // at one more thing that should be true. The plan is complete, the guess is
    // left out, and it is reported so a person can decide whether it mattered.
    if (first.kind === 'step' && first.step.action === 'assert' && hasObservedOutcome(completedSteps)) {
      goalAchieved = true;
      unverifiedExpectation = first.step.description;
      log.warn(`Left out an expectation that did not hold: "${unverifiedExpectation}"`);
      break;
    }

    failureReason = stuckOn;
    log.warn(`Interactive planning stopping: ${failureReason}`);
    break;
  }

  if (indexed) log.info(`Indexed selection finished with ${indexMisses} unresolved reference(s)`);

  return {
    steps: dropPresenceOnlyAssertions(completedSteps),
    goalAchieved,
    stepsExecuted: completedSteps.length,
    failureReason,
    unverifiedExpectation,
    elementSelection: indexed ? 'index' : 'selector',
    indexMisses,
    rejectedSteps,
  };
}

function buildPageView(snapshot: PageSnapshot | null, indexed: boolean): PageView {
  const url = snapshot?.url ?? '';
  if (!snapshot) return { url, context: 'No DOM snapshot available.', elementIndex: indexed ? [] : undefined };

  if (indexed) {
    const elementIndex = buildElementIndex(snapshot.elements ?? []);
    const context = `URL: ${snapshot.url}\nTitle: ${snapshot.title}\n\n${serializeElementIndex(elementIndex, snapshot.url)}`;
    return { url, context, elementIndex };
  }

  const context = serializeCompressedDOM({
    url: snapshot.url,
    title: snapshot.title,
    interactiveElements: snapshot.domCompressed,
    visibleText: '',
    truncated: false,
  });
  return { url, context };
}

function describeSteps(steps: readonly ExecutionStep[]): string {
  if (steps.length === 0) return 'None yet — this is the first step.';
  return steps
    .map((s, i) =>
      `${i + 1}. [${s.action}] ${s.description}${s.selector ? ` (sel: ${s.selector})` : ''}${s.value ? ` → "${s.value}"` : ''}`
    )
    .join('\n');
}

/** Ask the model for the next action and resolve it to a runnable step. Never throws. */
async function requestStep(
  aiClient: AIClientInterface,
  goal: string,
  view: PageView,
  stepsSoFar: string,
  order: number,
  hint: string | undefined,
  temperature: number,
  knowledgeContext?: string
): Promise<StepRequest> {
  const prompt = view.elementIndex ? PROMPTS.interactivePlanningIndexed : PROMPTS.interactivePlanning;
  let raw: string;
  try {
    raw = await aiClient.chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user(goal, view.url, view.context, stepsSoFar, hint, knowledgeContext) },
      ],
      { temperature, jsonMode: true, maxTokens: 512 }
    );
  } catch (err) {
    return { kind: 'error', reason: `AI call failed: ${err instanceof Error ? err.message : String(err)}` };
  }

  const parsed = parseNextAction(raw);
  if (!parsed) {
    log.warn(`Failed to parse AI response: ${raw.slice(0, 200)}`);
    return { kind: 'error', reason: 'AI returned unparseable JSON' };
  }

  const unusable = unusableStepReason(parsed);
  // A done-claim with a usable closing check, or none, is honoured below; one
  // whose only evidence always passes is not evidence — refuse it like any step.
  if (unusable && (!parsed.isDone || parsed.action === 'assert')) {
    return { kind: 'miss', reason: 'rejected', description: parsed.description, hint: unusable };
  }

  const target = resolveTarget(parsed, view.elementIndex);

  if (parsed.isDone) {
    // A completion signal is honoured even when its closing assert cannot be
    // resolved: the goal was reached, only the final check is dropped.
    const keepAssert = parsed.action === 'assert' && target.ok && target.selector;
    return { kind: 'done', step: keepAssert ? buildStep(parsed, order, target.selector) : undefined };
  }

  if (!target.ok) return { kind: 'miss', reason: 'index', description: parsed.description, hint: target.hint };

  const step = buildStep(parsed, order, target.selector);
  const failureHint = view.elementIndex && parsed.index !== undefined
    ? `Previous attempt failed. Element [${parsed.index}] did not work. Choose a different element or approach.`
    : `Previous attempt failed. Selector "${step.selector}" did not work. Look at the elements again and try a different selector or approach.`;
  return { kind: 'step', step, failureHint };
}

/** Record the step's signature and return a failure reason if planning is looping. */
function detectLoop(
  actionHistory: string[],
  step: ExecutionStep,
  completedSteps: readonly ExecutionStep[]
): string | undefined {
  const actionSig = `${step.action}:${step.selector ?? ''}:${step.value ?? ''}`;
  actionHistory.push(actionSig);

  // Single-step repeats (A→A→A)
  const repeatCount = actionHistory.filter((s) => s === actionSig).length;
  if (repeatCount > MAX_ACTION_REPEATS) {
    return `Loop detected: "${step.description}" repeated ${repeatCount} times. The planner is stuck.`;
  }

  // 2-step cycle pattern (last 4 entries form A-B-A-B)
  if (actionHistory.length >= 4) {
    const last4 = actionHistory.slice(-4);
    if (last4[0] === last4[2] && last4[1] === last4[3] && last4[0] !== last4[1]) {
      return `2-step loop detected: alternating between "${completedSteps[completedSteps.length - 1]?.description}" and "${step.description}"`;
    }
  }
  return undefined;
}

/**
 * Execute a step and, on success, record it plus any doc-grounded assertions.
 *
 * Interactive planning is the ONE place a real state diff is available at
 * generation time: it executes each step and observes the result. That is what
 * makes doc-grounded assertions possible — the docs say what should happen, the
 * diff says what did, and the assertion is written against the documented
 * expectation.
 */
async function executeAndRecord(
  tabId: number,
  step: ExecutionStep,
  pageUrl: string,
  completedSteps: ExecutionStep[],
  aiClient: AIClientInterface
): Promise<boolean> {
  const before = await tryCapture(tabId);
  if (!(await executeStep(tabId, step))) return false;

  const priorSteps = [...completedSteps];
  completedSteps.push(step);
  if (before) {
    const derived = await deriveAssertionsFor(tabId, step, before, pageUrl, completedSteps.length - 1, aiClient);
    // Emitted as ordinary assert steps so the rest of the pipeline needs no
    // special case, and each carries the documentation that justifies it.
    for (const assertStep of derived) {
      completedSteps.push({ ...assertStep, order: completedSteps.length + 1 });
    }
    // What the action was actually seen to do, on every channel it showed up on.
    const seen = new Set(derived.map((a) => `${a.assertType}|${a.assertExpected ?? ''}`));
    for (const assertStep of await observeOutcome(tabId, step, before, priorSteps)) {
      if (seen.has(`${assertStep.assertType}|${assertStep.assertExpected ?? ''}`)) continue;
      completedSteps.push({ ...assertStep, order: completedSteps.length + 1 });
    }
  }
  await delay(300); // brief pause for SPA state updates
  return true;
}

async function executeStep(tabId: number, step: ExecutionStep): Promise<boolean> {
  try {
    // The driver reports the real outcome via { success, error }. We must inspect
    // `success`, otherwise a click on a missing element is recorded as a verified
    // step and the whole "observe actual state" premise collapses.
    const response = await executeStepViaPort(
      {
        order: step.order,
        action: step.action,
        selector: step.selector,
        value: step.value,
        key: step.key,
        assertType: step.assertType,
        assertExpected: step.assertExpected,
        description: step.description,
        timeout: step.timeout ?? 5000,
      },
      tabId
    );
    const success = response?.success ?? false;
    if (!success) {
      log.warn(`Step ${step.order} reported failure: ${response?.error ?? 'unknown error'}`);
    }
    return success;
  } catch (err) {
    log.warn(`Step ${step.order} dispatch failed`, err);
    return false;
  }
}


function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


/** Has a submit's outcome (not merely a navigation) been observed and asserted? */
function hasObservedOutcome(steps: readonly ExecutionStep[]): boolean {
  return steps.some(
    (s) => s.action === 'assert' && s.assertType !== 'url' && s.description.endsWith('[observed]')
  );
}

// ── Observed-outcome assertions ──────────────────────────────────────────────

/** A save usually answers within this; one re-read covers a slow response. */
const OUTCOME_SETTLE_MS = [350, 900] as const;

/**
 * Read the outcome of an action, waiting briefly for an async save to land.
 * Never throws: a missing driver or snapshot yields no assertions.
 */
async function observeOutcome(
  tabId: number,
  step: ExecutionStep,
  before: StateSnapshot,
  priorSteps: readonly ExecutionStep[]
): Promise<ExecutionStep[]> {
  if (step.action !== 'click' && step.action !== 'press_key') return [];
  try {
    const driver = driverForTab(tabId);
    let best: ExecutionStep[] = [];
    for (const wait of OUTCOME_SETTLE_MS) {
      await delay(wait);
      const after = await captureState(driver);
      const diff = diffState(before, after, driver.networkLog());
      const found = observedOutcomeAssertions({ step, before, after, diff, priorSteps });
      if (found.length > best.length) best = found;
      if (diff.newMessages.length > 0 || diff.navigated) break;
    }
    if (best.length > 0) log.info(`Observed outcome: +${best.length} assertion(s) for "${step.description}"`);
    return best;
  } catch (err) {
    log.debug('Observed-outcome assertions skipped', err);
    return [];
  }
}

// ── Doc-grounded assertions (deeper oracles) ─────────────────────────────────

/** Capture state, or null when it cannot be observed. Never throws. */
async function tryCapture(tabId: number): Promise<StateSnapshot | null> {
  try {
    return await captureState(driverForTab(tabId));
  } catch {
    return null;
  }
}

/**
 * Ask the documentation what this step should have done, and emit assertions.
 *
 * The model converts documented prose into `Assertion` objects; it never returns a
 * verdict, and the assertions are schema-validated before they become steps (§6,
 * §8.0). When the docs say nothing about this action, nothing is emitted — that
 * silence is the guard that keeps this from inventing expectations.
 *
 * Only runs for steps that could change something: asking the docs what a `type`
 * step should have done wastes a call and invites a fabricated answer.
 */
async function deriveAssertionsFor(
  tabId: number,
  step: ExecutionStep,
  before: StateSnapshot,
  pageUrl: string,
  afterStep: number,
  aiClient: AIClientInterface
): Promise<ExecutionStep[]> {
  if (step.action !== 'click' && step.action !== 'press_key') return [];

  try {
    const driver = driverForTab(tabId);
    const after = await captureState(driver);
    const diff = diffState(before, after, driver.networkLog());

    const result = await deriveDocGroundedAssertions(
      {
        actionDescription: step.description,
        pageUrl,
        diff,
        afterStep,
      },
      aiClient
    );

    if (result.assertions.length === 0) return [];

    log.info(
      `Doc-grounded: +${result.assertions.length} assertion(s) for "${step.description}" ` +
        `from ${result.expectations.length} doc source(s)`
    );

    return result.assertions.map((a) => ({
      order: 0,
      action: 'assert' as const,
      assertType: a.kind as ExecutionStep['assertType'],
      selector: a.locator?.structural?.css ?? a.locator?.testid,
      assertExpected: a.expected,
      attribute: a.attribute,
      // The citation travels with the assertion: a doc-grounded check is only
      // trustworthy if a reader can see which document required it.
      description: `${a.description} [documented]`,
    }));
  } catch (err) {
    // A missing driver, a failed snapshot or an AI error must not stop planning.
    log.debug('Doc-grounded assertion derivation skipped', err);
    return [];
  }
}
