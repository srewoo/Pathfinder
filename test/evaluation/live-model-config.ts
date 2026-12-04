/**
 * Environment -> live-model configuration.
 *
 * Pure (takes the environment as an argument) so the defaults and the refusal
 * cases are testable without touching `process.env`.
 *
 * Absence is never defaulted into existence: no key, no model, or an unparseable
 * temperature or sample count all leave a field undefined, and
 * `planLiveModelRun` turns that into SKIPPED. Only genuinely optional knobs
 * (provider, temperature, samples, cap) have defaults.
 */
import type { LiveModelCredentials } from './live-model-tier';
import { PROMPT_VERSIONS } from '../../src/core/ai/prompt-versions';

export const PROVIDERS = ['openai', 'anthropic', 'google'] as const;
export type EvalProvider = (typeof PROVIDERS)[number];

export const DEFAULT_SAMPLES = 3;
export const DEFAULT_TEMPERATURE = 0;
export const DEFAULT_MAX_USD = 2;
export const MAX_TOKENS = 4096;

/** The one prompt this tier exercises. Recording the others would imply they ran. */
export const PROMPTS_UNDER_TEST = ['testPlanning'] as const;

export interface LiveModelConfig {
  credentials: LiveModelCredentials;
  provider: EvalProvider;
  maxUsd: number;
}

type Env = Readonly<Record<string, string | undefined>>;

function numberOr(raw: string | undefined, fallback: number): number | undefined {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function readLiveModelConfig(env: Env): LiveModelConfig {
  const provider = (env.PATHFINDER_EVAL_PROVIDER?.trim() || 'openai') as EvalProvider;
  // A typo'd provider must not quietly become the default: that would run a
  // different model than the one the operator believes they are measuring.
  if (!PROVIDERS.includes(provider)) {
    throw new Error(
      `PATHFINDER_EVAL_PROVIDER "${provider}" is not one of ${PROVIDERS.join(', ')}`
    );
  }
  const samples = numberOr(env.PATHFINDER_EVAL_SAMPLES, DEFAULT_SAMPLES);
  const temperature = numberOr(env.PATHFINDER_EVAL_TEMPERATURE, DEFAULT_TEMPERATURE);
  const maxUsd = numberOr(env.PATHFINDER_EVAL_MAX_USD, DEFAULT_MAX_USD);
  if (maxUsd === undefined || maxUsd <= 0) {
    throw new Error('PATHFINDER_EVAL_MAX_USD must be a positive number');
  }

  return {
    provider,
    maxUsd,
    credentials: {
      apiKey: env.PATHFINDER_EVAL_API_KEY?.trim() || undefined,
      model: env.PATHFINDER_EVAL_MODEL?.trim() || undefined,
      temperature,
      provider,
      maxTokens: MAX_TOKENS,
      promptVersions: Object.fromEntries(
        PROMPTS_UNDER_TEST.map((name) => [name, PROMPT_VERSIONS[name] ?? '0.0.0'])
      ),
      sampleSize: samples !== undefined && Number.isInteger(samples) ? samples : undefined,
    },
  };
}
