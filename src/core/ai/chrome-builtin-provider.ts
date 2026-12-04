/**
 * AI provider backed by Chrome's on-device Gemini Nano.
 *
 * Nothing leaves the machine and nothing is billed, which is the whole point —
 * and the reason it is a separate provider rather than a hidden fallback: its
 * context window is a small fraction of a cloud model's and its planning is
 * weaker, so the user should choose it knowingly.
 *
 * Each `chat()` call gets a fresh session. Pathfinder's calls are independent
 * (every prompt carries its own context), so a long-lived session would only
 * accumulate history that overflows the window. A prompt that does not fit is
 * trimmed — the largest text block loses its middle, with a visible marker —
 * rather than letting the API silently evict turns or throw.
 */
import type { AIClientInterface, ChatOptions, Message, MessageContent } from './ai-client';
import {
  BUILTIN_LANGUAGES,
  BUILTIN_MODEL_ID,
  contextWindowOf,
  getLanguageModel,
  measureUsage,
  type BuiltinContentPart,
  type BuiltinPrompt,
  type BuiltinSession,
  type LanguageModelStatic,
} from './chrome-builtin-api';
import { recordChatUsage } from './token-tracker';
import { createLogger } from '../../utils/logger';

const log = createLogger('chrome-builtin');

/** Share of the window kept free for the reply. */
const OUTPUT_RESERVE = 0.2;
/** On-device generation is slower than an API; a cloud-sized timeout cuts it off. */
const MIN_TIMEOUT_MS = 180_000;
const MAX_TRIM_PASSES = 6;
export const TRIM_MARKER = '\n…[trimmed to fit the on-device model]…\n';

function base64ToBlob(data: string, mimeType: string): Blob {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

function toBuiltinContent(content: MessageContent): string | BuiltinContentPart[] {
  if (typeof content === 'string') return content;
  return content.map((part) =>
    part.type === 'text'
      ? { type: 'text', value: part.text }
      : { type: 'image', value: base64ToBlob(part.data, part.mimeType) }
  );
}

function hasImages(messages: Message[]): boolean {
  return messages.some((m) => typeof m.content !== 'string' && m.content.some((p) => p.type === 'image'));
}

/** Pathfinder's cloud prompts sometimes wrap JSON in fences; Nano copies the habit. */
export function stripJsonFences(text: string): string {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1] : text;
}

/** Cut the middle out of `text` so it keeps `ratio` of its length, head and tail intact. */
export function trimMiddle(text: string, ratio: number): string {
  const keep = Math.max(0, Math.floor(text.length * ratio) - TRIM_MARKER.length);
  if (keep >= text.length) return text;
  const head = Math.ceil(keep * 0.6);
  return text.slice(0, head) + TRIM_MARKER + text.slice(text.length - (keep - head));
}

/** Index of the longest text in the non-system turns, the cheapest thing to shorten. */
function largestTextIndex(turns: Message[]): number {
  let best = -1;
  let bestLen = 0;
  turns.forEach((m, i) => {
    const len = typeof m.content === 'string' ? m.content.length : 0;
    if (len > bestLen) {
      best = i;
      bestLen = len;
    }
  });
  return best;
}

export class ChromeBuiltinProvider implements AIClientInterface {
  constructor(private readonly api: LanguageModelStatic | undefined = getLanguageModel()) {}

  async chat(messages: Message[], options: ChatOptions = {}): Promise<string> {
    const api = this.requireApi();
    const timeoutMs = Math.max(options.timeoutMs ?? 0, MIN_TIMEOUT_MS);
    const signal = AbortSignal.timeout(timeoutMs);
    const system = messages.filter((m) => m.role === 'system').map((m) => String(m.content)).join('\n\n');
    let turns = messages.filter((m) => m.role !== 'system');

    const session = await api.create({
      signal,
      ...(await this.sampling(api, options.temperature)),
      initialPrompts: system ? [{ role: 'system', content: system }] : undefined,
      expectedInputs: [
        { type: 'text', languages: [...BUILTIN_LANGUAGES] },
        ...(hasImages(turns) ? [{ type: 'image' as const }] : []),
      ],
      expectedOutputs: [{ type: 'text', languages: [...BUILTIN_LANGUAGES] }],
    });
    try {
      turns = await this.fitToWindow(session, turns);
      const input: BuiltinPrompt[] = turns.map((m) => ({
        role: m.role as BuiltinPrompt['role'],
        content: toBuiltinContent(m.content),
      }));
      const raw = await session.prompt(input, {
        signal,
        // Same contract as OpenAI's json_object mode: a single JSON object.
        ...(options.jsonMode ? { responseConstraint: { type: 'object' } } : {}),
      });
      const inputTokens = (await measureUsage(session, input).catch(() => undefined)) ?? 0;
      recordChatUsage(BUILTIN_MODEL_ID, inputTokens, Math.ceil(raw.length / 4));
      return options.jsonMode ? stripJsonFences(raw) : raw;
    } finally {
      session.destroy();
    }
  }

  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error('Chrome built-in AI has no embedding model. Pathfinder uses local embeddings with it.');
  }

  private requireApi(): LanguageModelStatic {
    if (!this.api) {
      throw new Error(
        'Chrome built-in AI (Gemini Nano) is not available here. Check Settings → AI Provider for requirements.'
      );
    }
    return this.api;
  }

  /** Extensions accept temperature and topK, but only together, within `params()` limits. */
  private async sampling(
    api: LanguageModelStatic,
    temperature: number | undefined
  ): Promise<{ temperature?: number; topK?: number }> {
    if (temperature === undefined || !api.params) return {};
    const params = await api.params().catch(() => undefined);
    if (!params) return {};
    return { temperature: Math.min(Math.max(0, temperature), params.maxTemperature), topK: params.defaultTopK };
  }

  /**
   * Shrink the largest text turn until the prompt fits with room for a reply.
   *
   * Measured, not estimated: the browser reports the token count the session
   * would use. When it cannot measure, the prompt is sent as is and an overflow
   * surfaces as the API's own QuotaExceededError.
   */
  private async fitToWindow(session: BuiltinSession, turns: Message[]): Promise<Message[]> {
    const window = contextWindowOf(session);
    if (!window) return turns;
    const budget = Math.floor(window * (1 - OUTPUT_RESERVE)) - (session.contextUsage ?? session.inputUsage ?? 0);
    let current = turns;
    // One more measurement than trims, so the last trim is checked too.
    for (let pass = 0; pass <= MAX_TRIM_PASSES; pass++) {
      const asPrompt = current.map((m) => ({ role: m.role as BuiltinPrompt['role'], content: toBuiltinContent(m.content) }));
      const used = await measureUsage(session, asPrompt);
      if (used === undefined || used <= budget) return current;
      const index = largestTextIndex(current);
      if (index < 0 || budget <= 0 || pass === MAX_TRIM_PASSES) break;
      const ratio = Math.max(0.1, (budget / used) * 0.9);
      current = current.map((m, i) => (i === index ? { ...m, content: trimMiddle(String(m.content), ratio) } : m));
      log.warn(`Prompt trimmed to fit Gemini Nano (${used} > ${budget} tokens)`);
    }
    throw new Error(
      'This request is too large for the on-device model even after trimming. ' +
        'Use a cloud provider for this step, or reduce the page or flow size.'
    );
  }
}
