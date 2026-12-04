// @vitest-environment node
/**
 * The live-model loop end to end, with a scripted client in place of a model.
 *
 * Real fixtures, real JsdomDriver, real prompt/parse path — only the network
 * call is replaced. What is asserted is the *scoring consequence* of each kind
 * of model behaviour, which is what no provider run could pin deterministically.
 */
import { describe, it, expect } from 'vitest';
import type { AIClientInterface, Message } from '../../../src/core/ai/ai-client';
import { BudgetExceededError } from '../../../src/core/budget/budget-guard';
import { runLiveModel } from '../../evaluation/live-model-runner';
import { INTENTS, suitableScenarios } from '../../evaluation/live-model-generate';
import { SCENARIOS, type Scenario } from '../../evaluation/scenarios';

type Reply = string | Error;

/** Replays replies in order and records what it was asked. */
class ScriptedClient implements AIClientInterface {
  readonly requests: Message[][] = [];
  private i = 0;
  constructor(private readonly replies: Reply[]) {}

  async chat(messages: Message[]): Promise<string> {
    this.requests.push(messages);
    const reply = this.replies[Math.min(this.i++, this.replies.length - 1)];
    if (reply instanceof Error) throw reply;
    return reply;
  }

  async embed(): Promise<number[][]> {
    throw new Error('embeddings must not be used by this tier');
  }
}

const plan = (steps: Array<Record<string, unknown>>): string =>
  JSON.stringify({ steps: steps.map((s, i) => ({ order: i + 1, description: String(s.action), ...s })) });

const scenario = (id: string): Scenario => {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error(`no scenario ${id}`);
  return s;
};

const FREE = () => ({ calls: 0, estimatedUsd: 0, pricingUnknown: false });
const SETTINGS = { temperature: 0, maxTokens: 512 };

function run(client: AIClientInterface, ids: string[], extra: Partial<Parameters<typeof runLiveModel>[0]> = {}) {
  return runLiveModel({
    client,
    scenarios: ids.map(scenario),
    sampleSize: 1,
    settings: SETTINGS,
    readUsage: FREE,
    budgetUsd: null,
    ...extra,
  });
}

const VALIDATION_PLAN = plan([
  { action: 'type', selector: "[data-testid='email']", value: 'not-an-email' },
  { action: 'click', selector: "[data-testid='submit-signup']" },
  { action: 'assert', selector: '#email-error', assertType: 'visible', timeout: 300 },
  { action: 'assert', selector: '#signup-done', assertType: 'not_visible', timeout: 300 },
]);

describe('scoring a generated plan against both variants', () => {
  it('given_a_plan_asserting_the_rejection_then_the_seeded_defect_is_detected', async () => {
    const r = await run(new ScriptedClient([VALIDATION_PLAN]), ['invalid-input-rejected']);

    expect(r.records[0].outcome).toBe('detected');
    expect(r.records[0].correct?.passed).toBe(true);
    expect(r.records[0].broken?.passed).toBe(false);
  });

  // The banner shows on both variants; only storage differs, and a plan has no
  // storage assertion. Recording this as a miss — not a detection — is the point.
  it('given_a_plan_that_only_checks_the_banner_then_the_defect_is_missed', async () => {
    const r = await run(
      new ScriptedClient([
        plan([
          { action: 'type', selector: '#display-name', value: 'Ada' },
          { action: 'click', selector: '#save-settings' },
          { action: 'assert', selector: '#save-banner', assertType: 'visible', timeout: 300 },
        ]),
      ]),
      ['save-persists']
    );

    expect(r.records[0].outcome).toBe('missed');
  });

  it('given_a_failing_backend_plan_asserting_the_error_text_then_the_lie_is_detected', async () => {
    const r = await run(
      new ScriptedClient([
        plan([
          { action: 'click', selector: '#create-order' },
          { action: 'assert', selector: '#order-status', assertType: 'text', assertExpected: 'could not', timeout: 300 },
        ]),
      ]),
      ['backend-failure-surfaced']
    );

    expect(r.records[0].outcome).toBe('detected');
  });

  it('given_a_plan_that_asserts_something_false_on_the_working_app_then_it_is_a_false_positive', async () => {
    const r = await run(
      new ScriptedClient([plan([{ action: 'assert', selector: '#save-banner', assertType: 'visible', timeout: 100 }])]),
      ['save-persists']
    );

    expect(r.records[0].outcome).toBe('false-positive');
    expect(r.totals.falsePositives).toBe(1);
    expect(r.falsePositiveGate).toBe('fail');
  });

  it('given_a_hallucinated_selector_then_it_is_not_executable_and_not_a_false_positive', async () => {
    const r = await run(
      new ScriptedClient([
        plan([{ action: 'assert', selector: '#does-not-exist', assertType: 'text', assertExpected: 'x', timeout: 100 }]),
      ]),
      ['save-persists']
    );

    expect(r.records[0].outcome).toBe('not-executable');
    expect(r.totals.falsePositives).toBe(0);
  });

  it('given_a_click_on_a_link_then_the_harness_follows_it_as_a_browser_would', async () => {
    const r = await run(
      new ScriptedClient([
        plan([
          { action: 'type', selector: "[data-testid='order-ref']", value: 'REF-4417' },
          { action: 'click', selector: "[data-testid='to-step-2']" },
          { action: 'assert', selector: "[data-testid='carried-ref']", assertType: 'text', assertExpected: 'REF-4417', timeout: 300 },
        ]),
      ]),
      ['journey-carries-value']
    );

    expect(r.records[0].outcome).toBe('detected');
  });
});

describe('failures of generation are counted, not hidden', () => {
  it('given_a_reply_that_is_not_json_then_it_is_unparseable', async () => {
    const r = await run(new ScriptedClient(['I cannot help with that']), ['save-persists']);

    expect(r.records[0].outcome).toBe('unparseable');
    expect(r.totals.executable).toBe(0);
    expect(r.falsePositiveGate).toBe('not-evaluable');
  });

  it('given_a_provider_error_then_the_sample_is_errored_and_the_run_continues', async () => {
    const client = new ScriptedClient([new Error('401 invalid api key'), VALIDATION_PLAN]);
    const r = await run(client, ['save-persists', 'invalid-input-rejected']);

    expect(r.records.map((x) => x.outcome)).toEqual(['errored', 'detected']);
    expect(r.records[0].detail).toMatch(/401/);
  });

  it('given_every_call_failing_then_nothing_is_reported_as_measured', async () => {
    const r = await run(new ScriptedClient([new Error('network down')]), ['save-persists'], { sampleSize: 2 });

    expect(r.totals).toMatchObject({ errored: 2, executable: 0, detected: 0 });
  });
});

describe('sampling and the spend cap', () => {
  it('given_a_sample_size_then_every_sample_makes_its_own_model_call', async () => {
    const client = new ScriptedClient([VALIDATION_PLAN]);
    const r = await run(client, ['invalid-input-rejected'], { sampleSize: 3 });

    expect(client.requests).toHaveLength(3);
    expect(r.totals.attempted).toBe(3);
    expect(r.planned).toBe(3);
  });

  it('given_the_cap_is_reached_then_remaining_samples_are_not_run_and_the_run_says_partial', async () => {
    let spent = 0;
    const client = new ScriptedClient([VALIDATION_PLAN]);
    const r = await run(client, ['invalid-input-rejected'], {
      sampleSize: 4,
      budgetUsd: 0.05,
      readUsage: () => ({ calls: client.requests.length, estimatedUsd: (spent = client.requests.length * 0.03), pricingUnknown: false }),
    });

    expect(spent).toBeGreaterThan(0.05);
    expect(r.totals.attempted).toBe(2);
    expect(r.totals.notRun).toBe(2);
    expect(r.usage.budgetExhausted).toBe(true);
    expect(client.requests).toHaveLength(2);
  });

  it('given_the_client_throws_a_budget_error_then_the_remaining_samples_are_not_run', async () => {
    const client = new ScriptedClient([new BudgetExceededError(1, 1.2, 3)]);
    const r = await run(client, ['save-persists', 'invalid-input-rejected']);

    expect(r.totals.notRun).toBe(2);
    expect(r.totals.errored).toBe(0);
    expect(r.usage.budgetExhausted).toBe(true);
  });
});

describe('what the model is shown', () => {
  it('given_a_generation_then_the_prompt_carries_the_page_but_never_names_the_defect_or_variant', async () => {
    const client = new ScriptedClient([VALIDATION_PLAN]);
    await run(client, ['invalid-input-rejected']);
    const sent = JSON.stringify(client.requests[0]);

    expect(sent).toContain('submit-signup');
    expect(sent).not.toMatch(/broken|seeded|defect|correct\//i);
  });

  it('given_any_suitable_scenario_then_an_intent_exists_so_a_new_scenario_cannot_be_silently_unmeasured', () => {
    for (const s of suitableScenarios(SCENARIOS)) expect(INTENTS[s.id], s.id).toBeDefined();
  });

  it('given_the_scenario_list_then_healing_and_layout_dependent_scenarios_are_left_out', () => {
    const ids = suitableScenarios(SCENARIOS).map((s) => s.id);

    expect(ids).not.toContain('renamed-control-still-reached');
    expect(ids).not.toContain('css-hidden-confirmation');
  });
});
