/**
 * The live-model tier entry point — `npm run evaluate:model`.
 *
 * A real model generates the tests, which are then run against both variants of
 * every suitable fixture. Needs credentials this repository does not carry; with
 * none, it prints the SKIPPED report and the test is *skipped*, which vitest
 * reports as skipped — never as passed.
 *
 * It is excluded from `npm run evaluate` (it spends money and needs a key) and
 * from `npx vitest run`, the same way browser.test.ts is.
 */
import { describe, it, expect } from 'vitest';
import { createAIClient } from '../../src/core/ai/ai-client';
import { configureBudget } from '../../src/core/budget/budget-guard';
import { costBreakdown, getTokenUsage, resetTokenUsage } from '../../src/core/ai/token-tracker';
import { MAX_TOKENS, readLiveModelConfig } from './live-model-config';
import { runLiveModel } from './live-model-runner';
import { suitableScenarios } from './live-model-generate';
import { formatLiveModel, planLiveModelRun } from './live-model-tier';
import { SCENARIOS } from './scenarios';

const config = readLiveModelConfig(process.env);
const plan = planLiveModelRun(config.credentials);

describe('live-model tier', () => {
  it('reports why it did not run when credentials are missing', (ctx) => {
    if (!plan.skipped) ctx.skip();
    // eslint-disable-next-line no-console
    console.log('\n' + formatLiveModel(plan) + '\n');
    // Skipped, not passed: nothing was measured.
    ctx.skip();
  });

  it(
    'measures generation quality against the fixtures',
    async (ctx) => {
      if (plan.skipped) ctx.skip();
      if (plan.skipped) return;
      const { model } = plan.provenance;

      resetTokenUsage();
      configureBudget({ limitUsd: config.maxUsd });
      const client = createAIClient({
        provider: config.provider,
        apiKey: config.credentials.apiKey!,
        model,
        // Embeddings are never used by this tier; local avoids any embedding call.
        embeddingModel: '',
        useLocalEmbeddings: true,
      });

      const results = await runLiveModel({
        client,
        scenarios: suitableScenarios(SCENARIOS),
        sampleSize: plan.provenance.sampleSize,
        settings: { temperature: plan.provenance.settings.temperature, maxTokens: MAX_TOKENS },
        budgetUsd: config.maxUsd,
        readUsage: () => {
          const c = costBreakdown(model);
          return { calls: getTokenUsage().requests, estimatedUsd: c.totalUsd, pricingUnknown: c.pricingUnknown };
        },
      });

      // eslint-disable-next-line no-console
      console.log('\n' + formatLiveModel({ ...plan, results }) + '\n');

      // The hard gate. A tier that produced no verdict at all must also fail
      // loudly: a bad key looks exactly like a model that never ran.
      expect(results.totals.executable, 'no plan ran to a verdict — nothing was measured').toBeGreaterThan(0);
      expect(results.totals.falsePositives, 'false positives on the working application').toBe(0);
    },
    // Real network, N samples x scenarios x two page loads.
    30 * 60_000
  );
});
