import type { AIClientInterface } from '../ai/ai-client';
import type { TestCase, ExecutionPlan, ExecutionStep, ActionType, AssertType, InteractionGraph, PageNode, PageEdge } from '../../storage/schemas';
import { PROMPTS } from '../ai/prompt-templates';
import { parseJSON, isPlanShape } from '../ai/validators';
import { searchByText, formatSearchResults } from '../knowledge/vector-search';
import { isPreplanCurrent } from '../executor/plan-promotion';
import { knowledgeForTest } from './planning-knowledge';
import { getPageSnapshot } from '../explorer/page-scanner';
import { loadGraph, loadGraphForGeneration, extractFormFieldsStructured, serializeNavigationMap } from '../explorer/interaction-graph';
import { getAllFlows, serializeFlowsForAI } from '../flow/flow-store';
import { serializeCompressedDOM } from '../../utils/dom-compress';
import { computePlanHash, getCachedPlan, cachePlan } from './plan-cache';
import { interactivePlan, type InteractivePlanOptions } from './interactive-planner';
import { renderStepsWithLocators } from '../test-gen/step-locators';
import { validateAndRepairPlan } from './plan-validator';
import { enrichAssertions } from '../test-gen/assertion-enricher';
import { testCaseDB } from '../../storage/indexed-db';
import { createLogger } from '../../utils/logger';

export type PlanningMode = 'single-shot' | 'interactive' | 'auto';

/** Optional external context that can be injected into planning. */
export interface PlanningContext {
  /** Serialized accessibility tree from CDP */
  accessibilityContext?: string;
  /** Serialized API spec from OpenAPI parser */
  apiContext?: string;
  /** Element-selection strategy for interactive planning. */
  interactive?: InteractivePlanOptions;
}

const log = createLogger('planner');

/**
 * Convert a test case into an executable plan.
 *
 * @param testCase  - The test case to plan.
 * @param aiClient  - AI client for planning + embeddings.
 * @param tabId     - The locked tab ID for this test run.
 * @param forceFresh - If true, skip cache and produce a new plan (used on retry).
 */
export async function planTest(
  testCase: TestCase,
  aiClient: AIClientInterface,
  tabId: number,
  forceFresh = false,
  extraContext?: PlanningContext,
  planningMode: PlanningMode = 'auto',
  validatePlan = true
): Promise<ExecutionPlan> {
  const snapshot = await getPageSnapshot(tabId);
  const pageUrl = snapshot?.url ?? '';
  const testSignature = [
    testCase.id,
    testCase.title,
    testCase.description,
    testCase.executionPresetId ?? '',
    testCase.executionPresetName ?? '',
    testCase.personaLabel ?? '',
    testCase.setupNotes ?? '',
    ...(testCase.setupSteps ?? []),
    ...(testCase.steps ?? []),
    ...(testCase.stepLocators ?? []).map((l) => l ?? ''),
  ].join('\n');

  // Include the live DOM element count so a cached plan is invalidated when the
  // page structure changes materially (new fields, removed sections) — not left
  // to the TTL alone. Previously this argument was omitted, making the
  // structural-change bucket dead.
  const hash = await computePlanHash(testSignature, pageUrl, snapshot?.elements?.length);

  if (!forceFresh) {
    const cached = await getCachedPlan(hash, testCase.id);
    if (cached) {
      log.info('Using cached plan', { testCaseId: testCase.id });
      return cached;
    }
  }

  // ── Deterministic preplan from captured selectors ─────────────────────────
  // Projected tests carry a structured plan built from selectors the explorer
  // actually clicked. Run it VERBATIM (no LLM) on the first attempt — the
  // strongest CDP-executability guarantee. Selectors are still validated against
  // the live page; if they later fail and a fresh plan is requested (forceFresh,
  // i.e. attempt 2), we fall through to LLM re-derivation below.
  if (!forceFresh && testCase.preplan?.length && !isPreplanCurrent(testCase)) {
    log.info(`Saved plan for "${testCase.title}" predates edits to its steps — re-planning`);
  }
  if (!forceFresh && testCase.preplan && testCase.preplan.length > 0 && isPreplanCurrent(testCase)) {
    let steps = groundNavigationSteps(testCase.preplan, testCase, pageUrl, await loadGraph());
    if (validatePlan) {
      try {
        const validation = await validateAndRepairPlan(tabId, steps);
        steps = validation.repairedSteps;
        if (validation.issues.length > 0) {
          const repaired = validation.issues.filter((i) => i.fixedSelector).length;
          log.info(`Preplan validation: ${validation.issues.length} selector issues (${repaired} auto-repaired)`);
          // An unrepaired issue is not cosmetic: it names a step the plan needs
          // and does not have. Logged at warn with the reason so it is findable,
          // rather than buried in an info-level count.
          for (const issue of validation.issues.filter((i) => !i.fixedSelector)) {
            log.warn(`Preplan step ${issue.stepOrder} unresolved: ${issue.description}`);
          }
        }
      } catch (err) {
        log.warn(`Preplan validation failed: ${err instanceof Error ? err.message : String(err)} — using captured selectors as-is`);
      }
    }
    if (steps.length > 0) {
      const startUrl = extractStartUrl(steps, pageUrl);
      if (startUrl && !testCase.startUrl) await testCaseDB.put({ ...testCase, startUrl });
      steps = await deepenAssertions(steps, testCase, startUrl ?? pageUrl);
      log.info(`Using deterministic preplan (${steps.length} captured-selector steps) for "${testCase.title}"`);
      return cachePlan(testCase.id, hash, { steps });
    }
    log.warn(`Preplan for "${testCase.title}" produced no usable steps — falling back to LLM planning`);
  }

  // ── Interactive planning (attempt 1, or always when mode=interactive) ──────
  const useInteractive =
    planningMode === 'interactive' ||
    (planningMode === 'auto' && !forceFresh);

  if (useInteractive) {
    // The steps (with their captured locators) are part of the goal: without
    // them interactive planning ignored everything the test recorded and
    // re-chose elements from the title alone.
    const located = renderStepsWithLocators(testCase.steps ?? [], testCase.stepLocators);
    const goal = [
      [testCase.title, testCase.description].filter(Boolean).join(' — '),
      located.length ? `Expected steps (use a [locator] when given):\n${located.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '',
    ].filter(Boolean).join('\n');
    try {
      // Product docs for this feature: the interactive path was the only
      // planning route that never saw the Knowledge base.
      const knowledgeContext = await knowledgeForTest(testCase, (texts) => aiClient.embed(texts));
      const result = await interactivePlan(tabId, goal, aiClient, undefined, {
        ...extraContext?.interactive,
        knowledgeContext,
      });
      // Only accept interactive plans that achieved the goal OR made meaningful progress.
      // Reject plans that got stuck in loops or never progressed past navigation.
      const hasFormInteraction = result.steps.some((s) => s.action === 'type' || s.action === 'select' || s.action === 'check' || s.action === 'assert');
      const isUsable = result.goalAchieved || (result.steps.length >= 3 && hasFormInteraction);

      if (result.steps.length > 0 && isUsable) {
        log.info(`Interactive planning produced ${result.steps.length} steps (goalAchieved: ${result.goalAchieved})`);
        if (!result.goalAchieved) {
          // Usable, but it stops short of the goal. Run it — the steps that work
          // are still evidence — but say so, and never cache it: a cached half
          // plan would be replayed as if it were the whole test.
          return {
            id: `incomplete-${testCase.id}`,
            testCaseId: testCase.id,
            testCaseHash: hash,
            steps: result.steps,
            cachedAt: new Date().toISOString(),
            incompleteReason: result.failureReason ?? 'The planner stopped before confirming the goal was reached.',
          };
        }
        const plan = await cachePlan(testCase.id, hash, { steps: result.steps });
        return result.unverifiedExpectation ? { ...plan, unverifiedExpectation: result.unverifiedExpectation } : plan;
      }
      const reason = !isUsable
        ? `steps lack form interaction (only clicks/navigates) — likely stuck`
        : result.failureReason ?? 'unknown reason';
      log.warn(`Interactive planning yielded unusable plan (${reason}) — falling back to single-shot`);
    } catch (err) {
      log.warn(`Interactive planning failed: ${err instanceof Error ? err.message : String(err)} — falling back to single-shot`);
    }
  }

  const domContext = snapshot
    ? serializeCompressedDOM({
        url: snapshot.url,
        title: snapshot.title,
        interactiveElements: snapshot.domCompressed,
        visibleText: '',
        truncated: false,
      })
    : 'No DOM snapshot available.';

  const [knowledgeResults, graph, flows] = await Promise.all([
    searchByText(
      `${testCase.title} ${testCase.description}`,
      (texts) => aiClient.embed(texts),
      3
    ),
    loadGraphForGeneration(),
    getAllFlows(),
  ]);
  const knowledgeContext = formatSearchResults(knowledgeResults);
  const applicationContext = buildApplicationContext(graph, flows);

  const expectedSteps = [
    ...(testCase.setupSteps?.map((step) => `[Setup] ${step}`) ?? []),
    ...renderStepsWithLocators(testCase.steps ?? [], testCase.stepLocators),
  ];

  const testDescription = [
    `Title: ${testCase.title}`,
    `Description: ${testCase.description}`,
    testCase.executionPresetName ? `Execution preset: ${testCase.executionPresetName}` : '',
    testCase.personaLabel ? `Persona: ${testCase.personaLabel}` : '',
    testCase.requiresAuthenticatedSession
      ? 'Precondition: the user must already be authenticated before the main scenario starts.'
      : '',
    testCase.setupNotes ? `Setup notes: ${testCase.setupNotes}` : '',
    expectedSteps.length
      ? `\nExpected steps:\n${expectedSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
      : '',
    pageUrl ? `\nCurrent page URL: ${pageUrl}` : '',
  ].filter(Boolean).join('\n');

  const prompt = PROMPTS.testPlanning;
  let raw: string;

  try {
    raw = await aiClient.chat(
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user(testDescription, domContext, knowledgeContext, applicationContext, extraContext?.accessibilityContext, extraContext?.apiContext) },
      ],
      { temperature: 0.1, jsonMode: true }
    );
  } catch (err) {
    throw new Error(`Test planning failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const parsedSteps = parsePlanResponse(raw);
  let steps = groundNavigationSteps(parsedSteps, testCase, pageUrl, graph);

  if (steps.length === 0) {
    throw new Error('AI returned an empty execution plan. Check the test description and DOM context.');
  }

  // ── Plan validation: check selectors against live page, auto-repair ────────
  if (validatePlan && planningMode !== 'interactive') {
    try {
      const validation = await validateAndRepairPlan(tabId, steps);
      steps = validation.repairedSteps;
      if (validation.issues.length > 0) {
        const repaired = validation.issues.filter((i) => i.fixedSelector).length;
        log.info(`Validated plan: ${validation.issues.length} selector issues (${repaired} auto-repaired)`);
      }
    } catch (err) {
      log.warn(`Plan validation failed: ${err instanceof Error ? err.message : String(err)} — continuing with original plan`);
    }
  }

  // Capture the starting URL from the first navigate step (or current page) for test isolation
  const startUrl = extractStartUrl(steps, pageUrl);
  if (startUrl && !testCase.startUrl) {
    await testCaseDB.put({ ...testCase, startUrl });
  }

  steps = await deepenAssertions(steps, testCase, startUrl ?? pageUrl);

  const plan = await cachePlan(testCase.id, hash, { steps });

  log.info(`Planned test "${testCase.title}" with ${steps.length} steps (startUrl: ${startUrl})`);
  return plan;
}

/**
 * Add grounded multi-channel assertions to a plan (deeper oracles).
 *
 * Runs on EVERY plan path — preplan and LLM alike — because a shallow assertion
 * set is the product's binding constraint regardless of how the steps were
 * produced. Zero tokens: everything added is derived from what exploration
 * actually observed.
 *
 * Never throws. A plan that could not be deepened is still a runnable plan, and
 * failing generation over a missing enrichment would be a worse outcome than a
 * shallower test.
 */
async function deepenAssertions(
  steps: ExecutionStep[],
  testCase: TestCase,
  pageUrl: string
): Promise<ExecutionStep[]> {
  try {
    const graph = (await loadGraph()) ?? undefined;
    // Negative tests assert the opposite: no write, and the app's real error.
    const negative = isNegativeTest(testCase);
    const result = enrichAssertions(steps, graph, { pageUrl, negative });
    if (result.added.length > 0) {
      log.info(
        `Deepened "${testCase.title}": +${result.added.length} grounded assertion(s), ` +
          `channels [${result.channels.join(', ')}] (zero AI cost)`
      );
    }
    return result.steps;
  } catch (err) {
    log.warn('Assertion enrichment failed — using the plan as generated', err);
    return steps;
  }
}

/**
 * Is this a negative test?
 *
 * Uses the schema's own `type` field rather than parsing the title. That matters
 * because a misclassification FLIPS the network assertion from "must be called"
 * to "must NOT be called" — turning a correct app into a failure. Title-sniffing
 * would get that wrong on a title like "Login rejects empty password" vs
 * "Error page loads correctly".
 */
function isNegativeTest(testCase: TestCase): boolean {
  return testCase.type === 'negative';
}

function extractStartUrl(steps: ExecutionStep[], currentUrl: string): string | undefined {
  const firstNavigate = steps.find((s) => s.action === 'navigate' && s.value);
  return firstNavigate?.value ?? currentUrl ?? undefined;
}

export function parsePlanResponse(raw: string): ExecutionStep[] {
  // Schema-validate the LLM output instead of a bare JSON.parse.
  const result = parseJSON(raw, isPlanShape);
  if (!result.ok) {
    log.warn(`Discarded malformed plan response: ${result.error}`);
    return [];
  }

  const steps: ExecutionStep[] = [];
  let dropped = 0;
  result.value.steps.forEach((s, idx) => {
    const action = validateAction(s['action']);
    if (action === null) {
      // Do NOT silently coerce an unrecognized action to "click" — that turns a
      // mis-emitted step into a real click on the page. Drop it and warn.
      log.warn(`Dropping plan step with unrecognized action "${String(s['action'])}": ${String(s['description'] ?? '')}`);
      dropped++;
      return;
    }
    const step: ExecutionStep = {
      order: Number(s['order'] ?? idx + 1),
      action,
      description: String(s['description'] ?? ''),
    };
    if (s['selector']) step.selector = String(s['selector']);
    if (s['value']) step.value = String(s['value']);
    if (s['timeout']) step.timeout = Number(s['timeout']);
    if (s['assertType']) step.assertType = validateAssertType(s['assertType']);
    if (s['assertExpected']) step.assertExpected = String(s['assertExpected']);
    if (s['key']) step.key = String(s['key']);
    if (s['attribute']) step.attribute = String(s['attribute']);
    if (s['targetSelector']) step.targetSelector = String(s['targetSelector']);
    steps.push(step);
  });
  if (dropped > 0) log.warn(`Plan parse dropped ${dropped} step(s) with unrecognized actions.`);
  return steps;
}

const VALID_ACTIONS: ActionType[] = [
  'click', 'double_click', 'type', 'navigate', 'wait', 'assert', 'scroll', 'hover',
  'select', 'check', 'uncheck', 'clear', 'press_key', 'drag_drop', 'upload_file', 'dismiss_dialog',
];

/**
 * Resolve a raw action to a known ActionType, applying common aliases.
 * Returns `null` for an unrecognized action so the caller can DROP the step —
 * silently coercing to "click" would turn a mis-emitted action into a real
 * click on the page.
 */
function validateAction(raw: unknown): ActionType | null {
  if (typeof raw === 'string' && VALID_ACTIONS.includes(raw as ActionType)) {
    return raw as ActionType;
  }
  if (typeof raw === 'string') {
    // Common aliases — map to correct types
    const aliases: Record<string, ActionType> = {
      fill: 'type',
      input: 'type',
      enter: 'type',
      tap: 'click',
      press: 'click',
      goto: 'navigate',
      go: 'navigate',
      visit: 'navigate',
      verify: 'assert',
      expect: 'assert',
      key: 'press_key',
      keyboard: 'press_key',
      dropdown: 'select',
      choose: 'select',
      upload: 'upload_file',
      file: 'upload_file',
      dismiss: 'dismiss_dialog',
      alert: 'dismiss_dialog',
      confirm: 'dismiss_dialog',
    };
    const alias = aliases[raw.toLowerCase()];
    if (alias) return alias;
  }
  return null;
}

const VALID_ASSERT_TYPES: AssertType[] = [
  'visible', 'not_visible', 'text', 'not_text', 'url', 'count', 'exact_count',
  'enabled', 'disabled', 'value', 'attribute', 'exists', 'not_exists',
  'api_called', 'api_not_called', 'api_status',
];

function validateAssertType(raw: unknown): AssertType {
  if (typeof raw === 'string' && VALID_ASSERT_TYPES.includes(raw as AssertType)) {
    return raw as AssertType;
  }
  return 'visible';
}

function buildApplicationContext(
  graph: Awaited<ReturnType<typeof loadGraph>>,
  flows: Awaited<ReturnType<typeof getAllFlows>>
): string {
  const pageList = graph?.nodes.length
    ? graph.nodes
        .map((node) => `- ${node.title || 'Untitled'}: ${node.url}`)
        .join('\n')
    : 'No explored pages available.';

  const formFields = graph ? extractFormFieldsStructured(graph) : 'No form fields captured.';
  const navigationMap = graph ? serializeNavigationMap(graph) : 'No navigation paths discovered.';
  const flowContext = serializeFlowsForAI(flows);

  return [
    'Known Pages:',
    pageList,
    '',
    'Navigation Map (click paths between pages):',
    navigationMap,
    '',
    'Known Form Fields:',
    formFields,
    '',
    'Learned Flows:',
    flowContext,
  ].join('\n');
}

function groundNavigationSteps(
  steps: ExecutionStep[],
  testCase: TestCase,
  currentPageUrl: string,
  graph: InteractionGraph | undefined
): ExecutionStep[] {
  if (!graph || graph.nodes.length === 0) {
    return steps;
  }

  const grounded: ExecutionStep[] = [];

  for (const step of steps) {
    if (step.action !== 'navigate') {
      grounded.push(step);
      continue;
    }

    grounded.push(...groundNavigateStep(step, testCase, currentPageUrl, graph));
  }

  return grounded.map((step, index) => ({ ...step, order: index + 1 }));
}

function groundNavigateStep(
  step: ExecutionStep,
  testCase: TestCase,
  currentPageUrl: string,
  graph: InteractionGraph
): ExecutionStep[] {
  const trustedUrl = resolveTrustedNavigateUrl(step.value, currentPageUrl, testCase.startUrl, graph);
  if (trustedUrl) {
    return [{ ...step, value: trustedUrl }];
  }

  const targetNode = inferTargetPageNode(step, testCase, graph);
  if (!targetNode) {
    log.warn('Planner returned an ungrounded navigate step with no matching known page', {
      description: step.description,
      value: step.value,
    });
    return [{ ...step, value: testCase.startUrl || currentPageUrl }];
  }

  const sourceNode = findBestSourceNode(currentPageUrl, testCase.startUrl, graph);
  const path = sourceNode ? findNavigationPath(sourceNode.url, targetNode.url, graph) : null;

  if (path && path.length > 0) {
    log.info('Rewriting invented navigate step to explored click path', {
      from: sourceNode?.url,
      to: targetNode.url,
      hops: path.length,
    });
    return path.map((edge, index) => ({
      order: step.order + index,
      action: 'click',
      selector: edge.selector,
      description: buildGroundedClickDescription(edge, graph),
    }));
  }

  log.info('Rewriting invented navigate step to known explored page URL', {
    inferredTarget: targetNode.url,
    description: step.description,
    originalValue: step.value,
  });
  return [
    {
      ...step,
      value: targetNode.url,
      description: `Navigate to known page ${targetNode.title || targetNode.url}`,
    },
  ];
}

function resolveTrustedNavigateUrl(
  rawUrl: string | undefined,
  currentPageUrl: string,
  testStartUrl: string | undefined,
  graph: InteractionGraph
): string | null {
  if (!rawUrl) return null;

  const resolved = resolveUrl(rawUrl, currentPageUrl || testStartUrl);
  if (!resolved) return null;

  const trustedUrls = new Set<string>([
    currentPageUrl,
    testStartUrl ?? '',
    ...graph.nodes.map((node) => node.url),
  ]);

  return trustedUrls.has(resolved) ? resolved : null;
}

function inferTargetPageNode(
  step: ExecutionStep,
  testCase: TestCase,
  graph: InteractionGraph
): PageNode | null {
  const directHint = [step.value, step.description]
    .filter(Boolean)
    .join(' ')
    .trim();
  const broadHint = [
    directHint,
    testCase.title,
    testCase.description,
    ...(testCase.steps ?? []),
    ...(testCase.setupSteps ?? []),
  ]
    .filter(Boolean)
    .join(' ');

  const candidates = graph.nodes
    .map((node) => ({
      node,
      score: scorePageNode(node, directHint) * 2 + scorePageNode(node, broadHint),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score);

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].node;
  if (candidates[0].score >= candidates[1].score + 3) return candidates[0].node;

  return candidates[0].score >= 4 ? candidates[0].node : null;
}

function scorePageNode(node: PageNode, hint: string): number {
  const normalizedHint = tokenize(hint);
  if (normalizedHint.length === 0) return 0;

  const pageTitle = tokenize(node.title);
  const pageUrl = tokenize(node.url.replace(/https?:\/\//, '').replace(/[/?#._-]+/g, ' '));

  let score = 0;
  for (const token of normalizedHint) {
    if (pageTitle.includes(token)) score += 3;
    else if (pageUrl.includes(token)) score += 2;
  }

  const titleText = pageTitle.join(' ');
  const urlText = pageUrl.join(' ');
  const phrase = normalizedHint.join(' ');
  if (titleText.includes(phrase)) score += 4;
  if (urlText.includes(phrase)) score += 3;

  return score;
}

function findBestSourceNode(
  currentPageUrl: string,
  testStartUrl: string | undefined,
  graph: InteractionGraph
): PageNode | null {
  if (currentPageUrl) {
    const current = graph.nodes.find((node) => node.url === currentPageUrl);
    if (current) return current;
  }

  if (testStartUrl) {
    const start = graph.nodes.find((node) => node.url === testStartUrl);
    if (start) return start;
  }

  return null;
}

function findNavigationPath(
  fromUrl: string,
  toUrl: string,
  graph: InteractionGraph
): PageEdge[] | null {
  if (fromUrl === toUrl) return [];

  const queue: Array<{ url: string; path: PageEdge[] }> = [{ url: fromUrl, path: [] }];
  const visited = new Set<string>([fromUrl]);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;

    const outgoing = graph.edges.filter((edge) => edge.from === current.url);
    for (const edge of outgoing) {
      if (visited.has(edge.to)) continue;
      const nextPath = [...current.path, edge];
      if (edge.to === toUrl) {
        return nextPath;
      }
      visited.add(edge.to);
      queue.push({ url: edge.to, path: nextPath });
    }
  }

  return null;
}

function buildGroundedClickDescription(edge: PageEdge, graph: InteractionGraph): string {
  const toNode = graph.nodes.find((node) => node.url === edge.to);
  return `Click ${edge.label} to open ${toNode?.title || edge.to}`;
}

function resolveUrl(rawUrl: string, baseUrl?: string): string | null {
  try {
    return new URL(rawUrl, baseUrl).toString();
  } catch {
    return null;
  }
}

function tokenize(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !COMMON_TOKENS.has(token));
}

const COMMON_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'then',
  'page',
  'open',
  'navigate',
  'click',
  'view',
  'user',
  'verify',
  'tab',
]);
