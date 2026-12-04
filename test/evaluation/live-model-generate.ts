/**
 * Generation half of the live-model tier: from a page and an intent to a plan.
 *
 * ## What is the product's, and what is not
 *
 * Used unchanged from the product: the `testPlanning` system and user prompts,
 * `compressDOM` (the page context the planner sees), and `parsePlanResponse`
 * (JSON validation, action aliasing, dropping of unrecognised actions).
 *
 * Not used: `planTest` itself. It reads the live tab through `chrome.*`, loads
 * the interaction graph and knowledge base from IndexedDB, and validates
 * selectors against a real page — none of which exist outside the extension. So
 * the model here is given what it would be given on a first visit to an
 * unexplored page: the compressed DOM, no application map, no product knowledge.
 * That is a harder prompt than the shipped one gets after exploration, and the
 * README says so; the measurement is of cold-start generation.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import type { AIClientInterface } from '../../src/core/ai/ai-client';
import { PROMPTS } from '../../src/core/ai/prompt-templates';
import { clearResponseCache } from '../../src/core/ai/response-cache';
import { parsePlanResponse } from '../../src/core/planner/test-planner';
import { compressDOM, serializeCompressedDOM } from '../../src/utils/dom-compress';
import type { ExecutionStep } from '../../src/storage/schemas';
import type { Scenario } from './scenarios';

export const FIXTURE_ROOT = resolve(__dirname, 'fixture-app');

/**
 * What the user would type, per scenario — and nothing more.
 *
 * Each states the situation and the expectation a requirement would state. None
 * names the defect, which variant is loaded, or the oracle that finds it: that
 * is the model's job, and a hint here would measure the hint.
 */
export const INTENTS: Record<string, { title: string; description: string }> = {
  'save-persists': {
    title: 'Save the display name',
    description: 'A user changes their display name on the settings page and saves it. Verify the save works.',
  },
  'backend-failure-surfaced': {
    title: 'Create an order while the order service is down',
    description:
      'The order API is currently failing with HTTP 500. A user clicks Create. Verify the page reports what happened correctly.',
  },
  'invalid-input-rejected': {
    title: 'Sign up with an invalid email',
    description: 'A user enters "not-an-email" and submits the sign-up form. Verify invalid input is handled correctly.',
  },
  'delayed-content-arrives': {
    title: 'Load the report',
    description: 'A user clicks Load on the report page. Verify the report content is shown.',
  },
  'modal-form-usable': {
    title: 'Invite a team member',
    description: 'A user clicks Invite member. Verify the invite dialog opens and can be used to invite someone.',
  },
  'expired-session-reported': {
    title: 'Save a profile after being idle',
    description:
      'A user types a bio, stays idle for a moment, then clicks Save. The session times out shortly after the page loads. Verify the outcome is correct.',
  },
  'journey-carries-value': {
    title: 'Two-step order',
    description:
      'A user enters an order reference "REF-4417" on step 1, continues to step 2 (journey-2.html), and confirms. Verify the order flow completes.',
  },
};

/** Scenarios this tier can generate for: real defects, judgeable on jsdom. */
export function suitableScenarios(all: readonly Scenario[]): Scenario[] {
  return all.filter((s) => s.measures === 'defect-detection' && s.requiresTier === undefined);
}

/**
 * The page as the planner would see it, taken from the `correct` variant.
 *
 * Scripts are NOT run: this is the page as first loaded, before any interaction,
 * so elements a defect-free script would reveal later are correctly absent.
 * `compressDOM` reads `window` and `Node` as globals, which exist in the
 * extension and not in Node, so they are lent to it for the one call.
 */
export function pageContext(page: string): string {
  const html = readFileSync(resolve(FIXTURE_ROOT, 'correct', page), 'utf-8');
  const dom = new JSDOM(html, { url: `http://fixture.local/${page}` });
  const g = globalThis as Record<string, unknown>;
  const lent = { window: dom.window, Node: dom.window.Node };
  const saved = Object.fromEntries(Object.keys(lent).map((k) => [k, g[k]]));
  Object.assign(g, lent);
  try {
    return serializeCompressedDOM(compressDOM(dom.window.document));
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
    dom.window.close();
  }
}

export interface GenerationSettings {
  temperature: number;
  maxTokens: number;
}

export interface GeneratedPlan {
  steps: ExecutionStep[];
  raw: string;
}

/**
 * Ask the model for a plan.
 *
 * The response cache is cleared first. At temperature <= 0.1 the client caches
 * by prompt, so sample 2 of N would be a free replay of sample 1 — reporting "N
 * samples" for what was one call. Clearing it makes the sample count real.
 */
export async function generatePlan(
  client: AIClientInterface,
  scenario: Scenario,
  settings: GenerationSettings
): Promise<GeneratedPlan> {
  const intent = INTENTS[scenario.id];
  if (!intent) throw new Error(`No test intent defined for scenario "${scenario.id}"`);

  const url = `http://fixture.local/${scenario.page}`;
  const testDescription = `Title: ${intent.title}\nDescription: ${intent.description}\n\nCurrent page URL: ${url}`;
  const prompt = PROMPTS.testPlanning;

  clearResponseCache();
  const raw = await client.chat(
    [
      { role: 'system', content: prompt.system },
      {
        role: 'user',
        content: prompt.user(
          testDescription,
          pageContext(scenario.page),
          'No relevant knowledge found.',
          'No application map available — this is a first visit to the page.'
        ),
      },
    ],
    { temperature: settings.temperature, maxTokens: settings.maxTokens, jsonMode: true }
  );
  return { steps: parsePlanResponse(raw), raw };
}
