import type { Settings } from '../../storage/schemas';
import { createAIClient, type AIClientConfig, type AIClientInterface } from './ai-client';

/**
 * The single place settings become an AI client.
 *
 * The service worker used to repeat the same five-field object literal at every
 * call site, so a new option (gateway URL, redaction) would have had to be added
 * thirteen times — and missing one would silently route that path around it.
 */
export function aiConfigFromSettings(settings: Settings): AIClientConfig {
  return {
    provider: settings.provider,
    apiKey: settings.apiKey,
    model: settings.model,
    embeddingModel: settings.embeddingModel,
    useLocalEmbeddings: settings.provider === 'chrome-builtin' || settings.useLocalEmbeddings,
    baseUrl: settings.apiBaseUrl?.trim() || undefined,
    redactPii: settings.redactPii ?? true,
  };
}

/**
 * Whether a model can be called: a key, a gateway that supplies one, or the
 * on-device model, which needs neither.
 */
export function hasAiAccess(settings: Pick<Settings, 'apiKey' | 'apiBaseUrl'> & Partial<Pick<Settings, 'provider'>>): boolean {
  if (settings.provider === 'chrome-builtin') return true;
  return Boolean(settings.apiKey?.trim() || settings.apiBaseUrl?.trim());
}

export function createAIClientFromSettings(settings: Settings): AIClientInterface {
  return createAIClient(aiConfigFromSettings(settings));
}
