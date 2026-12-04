import type { AIClientInterface, Message, ChatOptions, MessageContent } from './ai-client';
import { recordChatUsage } from './token-tracker';
import { createLogger } from '../../utils/logger';
import { resolveBaseUrl } from './base-url';

const log = createLogger('anthropic');

export class AnthropicProvider implements AIClientInterface {
  private readonly baseUrl: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    baseUrl?: string
  ) {
    this.baseUrl = resolveBaseUrl(baseUrl, 'https://api.anthropic.com/v1');
  }

  async chat(messages: Message[], options: ChatOptions = {}): Promise<string> {
    const { temperature = 0.3, maxTokens = 4096, timeoutMs = 60_000 } = options;

    const systemMessage = messages.find((m) => m.role === 'system');
    const userMessages = messages.filter((m) => m.role !== 'system');

    // Anthropic accepts temperature 0–1 inclusive. Models with extended
    // thinking enabled (Claude 4.x with thinking) require temperature=1.0;
    // we don't enable thinking by default, but clamp to [0, 1] defensively.
    const safeTemperature = Math.max(0, Math.min(1, temperature));

    const response = await fetch(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        // Required for any request carrying a browser Origin, which a service
        // worker fetch does. The model catalogue already sent it; chat did not.
        'anthropic-dangerous-direct-browser-access': 'true',
        // A gateway may inject the key itself, so an empty key sends no header.
        ...(this.apiKey ? { 'x-api-key': this.apiKey } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: this.model,
        max_tokens: maxTokens,
        temperature: safeTemperature,
        system: typeof systemMessage?.content === 'string' ? systemMessage.content : undefined,
        messages: userMessages.map((m) => ({
          role: m.role,
          content: formatContentAnthropic(m.content),
        })),
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Anthropic API error ${response.status}: ${error}`);
    }

    const data = await response.json() as {
      content: Array<{ type: string; text: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    const text = data.content.find((c) => c.type === 'text')?.text;
    if (!text) throw new Error('Anthropic returned empty response');

    if (data.usage) {
      recordChatUsage(this.model, data.usage.input_tokens ?? 0, data.usage.output_tokens ?? 0);
    }
    log.debug('Chat completed', { model: this.model, usage: data.usage });
    return text;
  }

  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error(
      'Anthropic does not have a native embedding API. Please switch to OpenAI or Google for embedding generation.'
    );
  }
}

function formatContentAnthropic(content: MessageContent): unknown {
  if (typeof content === 'string') return content;
  return content.map((part) => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    return { type: 'image', source: { type: 'base64', media_type: part.mimeType, data: part.data } };
  });
}
