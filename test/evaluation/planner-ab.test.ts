/**
 * Planner A/B tier — `npm run evaluate:planner-ab`.
 *
 * Runs the SHIPPED interactive planner with a real model against real pages in
 * a real browser, once with selector selection and once with indexed selection,
 * on the same flows and samples. Only the two ports the planner reaches through
 * chrome.* are substituted (see planner-ab/page-port.ts); everything else —
 * prompts, parsing, resolution, loop detection, retries — is product code.
 *
 * Environment:
 *   PATHFINDER_EVAL_API_KEY, PATHFINDER_EVAL_MODEL   required; absent → SKIPPED
 *   PATHFINDER_EVAL_PROVIDER    openai | anthropic | google (default openai)
 *   PATHFINDER_EVAL_BASE_URL    optional LLM gateway
 *   PATHFINDER_EVAL_SAMPLES     plans per flow per mode (default 2)
 *   PATHFINDER_EVAL_MAX_USD     spend cap (default 2)
 *   PATHFINDER_EVAL_FLOWS       JSON file of flows for your own app (default: fixture app)
 *   PATHFINDER_EVAL_PROFILE     Chrome profile dir already logged in to that app (runs headed)
 *   PATHFINDER_EVAL_ONLY        comma-separated flow names
 *   PATHFINDER_EVAL_OUT         write raw results JSON here
 */
import { describe, it, expect, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import { chromium, type BrowserContext, type Page } from 'playwright';
import type { ExecutionStep } from '../../src/storage/schemas';
import { createAIClient } from '../../src/core/ai/ai-client';
import type { AIProvider } from '../../src/storage/schemas';
import { clearResponseCache } from '../../src/core/ai/response-cache';
import { configureBudget, BudgetExceededError } from '../../src/core/budget/budget-guard';
import { costBreakdown, getTokenUsage, resetTokenUsage } from '../../src/core/ai/token-tracker';
import { PROMPT_VERSIONS } from '../../src/core/ai/prompt-versions';
import { snapshotPage, runStep } from './planner-ab/page-port';
import { loadFlows, FIXTURE_FLOWS, type Flow } from './planner-ab/flows';
import { REFERENCE_PLANS } from './planner-ab/reference-plans';
import { formatReport, type Mode, type SampleResult } from './planner-ab/report';

const port = vi.hoisted(() => ({ page: undefined as Page | undefined, failedExecutions: 0 }));

vi.mock('../../src/core/explorer/page-scanner', () => ({
  getPageSnapshot: async () => (port.page ? snapshotPage(port.page) : null),
}));
vi.mock('../../src/core/step-executor', () => ({
  executeStep: async (step: ExecutionStep) => {
    const out = await runStep(port.page!, step);
    if (!out.success) port.failedExecutions++;
    return out;
  },
  // No CDP here: doc-grounded assertions are skipped in both modes alike.
  driverForTab: () => { throw new Error('no CDP driver in the planner A/B harness'); },
  canExecuteStep: () => true,
  releaseTab: () => undefined,
}));

const { interactivePlan } = await import('../../src/core/planner/interactive-planner');

const env = process.env;
const apiKey = env.PATHFINDER_EVAL_API_KEY?.trim();
const model = env.PATHFINDER_EVAL_MODEL?.trim();
const provider = (env.PATHFINDER_EVAL_PROVIDER?.trim() || 'openai') as AIProvider;
const samples = Number(env.PATHFINDER_EVAL_SAMPLES ?? 2);
const maxUsd = Number(env.PATHFINDER_EVAL_MAX_USD ?? 2);
const MODES: readonly Mode[] = ['selector', 'index'];

async function openContext(): Promise<{ ctx: BrowserContext; close: () => Promise<void> }> {
  const profile = env.PATHFINDER_EVAL_PROFILE?.trim();
  if (profile) {
    const ctx = await chromium.launchPersistentContext(profile, { headless: false });
    return { ctx, close: () => ctx.close() };
  }
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  return { ctx, close: () => browser.close() };
}

async function replay(ctx: BrowserContext, flow: Flow, steps: readonly ExecutionStep[]): Promise<boolean> {
  const page = await ctx.newPage();
  try {
    await page.goto(flow.startUrl);
    for (const step of steps) {
      if (!(await runStep(page, step)).success) return false;
    }
    return await flow.reached(page);
  } finally {
    await page.close();
  }
}

async function runSample(ctx: BrowserContext, client: ReturnType<typeof createAIClient>, flow: Flow, mode: Mode, sample: number): Promise<SampleResult> {
  const page = await ctx.newPage();
  port.page = page;
  port.failedExecutions = 0;
  clearResponseCache(); // N samples must be N real calls
  const before = getTokenUsage();
  const t0 = Date.now();
  const base = { flow: flow.name, mode, sample };
  try {
    await page.goto(flow.startUrl);
    const plan = await interactivePlan(1, flow.goal, client, 20, { indexedElements: mode === 'index' });
    const reached = await flow.reached(page).catch(() => false);
    const after = getTokenUsage();
    return {
      ...base,
      claimedDone: plan.goalAchieved,
      reached,
      replayed: await replay(ctx, flow, plan.steps),
      steps: plan.steps.length,
      indexMisses: plan.indexMisses,
      rejectedSteps: plan.rejectedSteps,
      failedExecutions: port.failedExecutions,
      aiCalls: after.requests - before.requests,
      inputTokens: after.inputTokens - before.inputTokens,
      outputTokens: after.outputTokens - before.outputTokens,
      ms: Date.now() - t0,
      failureReason: plan.failureReason,
      planSteps: plan.steps.map((st) => `${st.action} ${st.selector ?? ''} ${st.value ?? ''} — ${st.description}`.trim()),
      // A provider refusal is not a planning result: the model never chose anything.
      error: plan.failureReason?.startsWith('AI call failed') && plan.steps.length === 0 ? plan.failureReason : undefined,
    };
  } catch (err) {
    if (err instanceof BudgetExceededError) throw err;
    return {
      ...base, claimedDone: false, reached: false, replayed: false, steps: 0, indexMisses: 0, rejectedSteps: 0,
      failedExecutions: port.failedExecutions, aiCalls: 0, inputTokens: 0, outputTokens: 0,
      ms: Date.now() - t0, error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    port.page = undefined;
    await page.close();
  }
}

describe('planner A/B: selector vs indexed element selection', () => {
  // Free, no model: proves the fixture, the ports and every ground-truth check
  // agree before any money is spent measuring the planner against them.
  it('harness self-check: reference plans reach every fixture flow\'s ground truth', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      for (const flow of FIXTURE_FLOWS) {
        await page.goto('about:blank');
        await page.goto(flow.startUrl);
        expect(await flow.reached(page), `${flow.name}: already reached before any step`).toBe(false);
        for (const step of REFERENCE_PLANS[flow.name]) {
          expect((await runStep(page, step)).error, `${flow.name}: ${step.selector}`).toBeUndefined();
        }
        expect(await flow.reached(page), `${flow.name}: not reached by the reference plan`).toBe(true);
      }
      // Playwright-only syntax must fail as document.querySelector would.
      expect((await runStep(page, { order: 1, action: 'click', selector: 'button:has-text("New project")', description: '' })).success).toBe(false);
    } finally {
      await browser.close();
    }
  }, 120_000);

  it('reports why it did not run without credentials', (t) => {
    if (apiKey && model) t.skip();
    // eslint-disable-next-line no-console
    console.log('\nSKIPPED: set PATHFINDER_EVAL_API_KEY and PATHFINDER_EVAL_MODEL to run the planner A/B tier.\n');
    t.skip();
  });

  it('measures both modes on the same flows', async (t) => {
    if (!apiKey || !model) return t.skip();
    if (!Number.isInteger(samples) || samples < 1) throw new Error('PATHFINDER_EVAL_SAMPLES must be a whole number ≥ 1');

    const flows = loadFlows(env);
    resetTokenUsage();
    configureBudget({ limitUsd: maxUsd });
    const client = createAIClient({
      provider, apiKey, model, embeddingModel: '', useLocalEmbeddings: true,
      baseUrl: env.PATHFINDER_EVAL_BASE_URL?.trim() || undefined,
    });

    const { ctx, close } = await openContext();
    const results: SampleResult[] = [];
    let partial = false;
    try {
      outer: for (let s = 1; s <= samples; s++) {
        for (const flow of flows) {
          // Alternate which mode goes first so warm-up or drift cannot favour one.
          const order = (s + flows.indexOf(flow)) % 2 === 0 ? MODES : [...MODES].reverse();
          for (const mode of order) {
            try {
              results.push(await runSample(ctx, client, flow, mode, s));
            } catch (err) {
              if (err instanceof BudgetExceededError) { partial = true; break outer; }
              throw err;
            }
          }
        }
      }
    } finally {
      await close();
    }

    const cost = costBreakdown(model);
    const header = [
      `## Planner A/B — ${provider}/${model}`,
      `Flows: ${flows.length} (${env.PATHFINDER_EVAL_FLOWS ? 'external' : 'fixture app'}), samples per flow per mode: ${samples}${partial ? ' — PARTIAL: spend cap reached' : ''}`,
      `Prompts: interactivePlanning@${PROMPT_VERSIONS.interactivePlanning}, interactivePlanningIndexed@${PROMPT_VERSIONS.interactivePlanningIndexed}`,
      `Cost: ${cost.pricingUnknown ? 'unknown (no published price)' : `~$${cost.totalUsd.toFixed(3)}`}, calls: ${getTokenUsage().requests}`,
    ].join('\n');
    // eslint-disable-next-line no-console
    console.log('\n' + formatReport(results, header) + '\n');
    if (env.PATHFINDER_EVAL_OUT) writeFileSync(env.PATHFINDER_EVAL_OUT, JSON.stringify(results, null, 2));

    // A measurement, not a pass/fail on either mode: only fail when nothing ran.
    const measured = results.filter((r) => !r.error).length;
    expect(measured, 'no plan reached the model — nothing was measured (check key and model access)').toBeGreaterThan(0);
  }, 60 * 60_000);
});
