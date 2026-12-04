/**
 * The on-device provider against a scripted `LanguageModel`.
 *
 * The real API exists only inside Chrome on supported hardware, so these tests
 * pin the contract Pathfinder relies on: how messages are mapped, how sampling
 * is clamped, how an oversized prompt is trimmed, and that sessions are always
 * destroyed. Whether Gemini Nano writes GOOD tests is not something a unit test
 * can say — see the README's limitations.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ChromeBuiltinProvider,
  TRIM_MARKER,
  stripJsonFences,
  trimMiddle,
} from '../../../src/core/ai/chrome-builtin-provider';
import { checkBuiltinStatus, type LanguageModelStatic, type BuiltinPrompt } from '../../../src/core/ai/chrome-builtin-api';
import { createAIClient } from '../../../src/core/ai/ai-client';
import { hasAiAccess } from '../../../src/core/ai/client-from-settings';

interface FakeOptions {
  reply?: string;
  contextWindow?: number;
  /** Tokens per character of prompt text, for the measurement fake. */
  tokensPerChar?: number;
}

function fakeLanguageModel({ reply = 'ok', contextWindow = 4_000, tokensPerChar = 0.25 }: FakeOptions = {}) {
  const prompts: BuiltinPrompt[][] = [];
  const createOptions: unknown[] = [];
  const destroy = vi.fn();
  const measure = async (input: BuiltinPrompt[] | string) => {
    const text = typeof input === 'string'
      ? input
      : input.map((p) => (typeof p.content === 'string' ? p.content : p.content.map((c) => (c.type === 'text' ? c.value : '')).join(''))).join('');
    return Math.ceil(text.length * tokensPerChar);
  };
  const api: LanguageModelStatic = {
    availability: vi.fn().mockResolvedValue('available'),
    params: vi.fn().mockResolvedValue({ defaultTopK: 3, maxTopK: 8, defaultTemperature: 1, maxTemperature: 2 }),
    create: vi.fn(async (options) => {
      createOptions.push(options);
      return {
        contextWindow,
        contextUsage: 0,
        measureContextUsage: measure,
        prompt: async (input: BuiltinPrompt[] | string) => {
          prompts.push(input as BuiltinPrompt[]);
          return reply;
        },
        destroy,
      };
    }),
  };
  return { api, prompts, createOptions, destroy };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ChromeBuiltinProvider.chat', () => {
  it('given_a_system_and_user_message_then_the_system_prompt_seeds_the_session', async () => {
    const fake = fakeLanguageModel({ reply: 'done' });
    const reply = await new ChromeBuiltinProvider(fake.api).chat([
      { role: 'system', content: 'You are a test planner.' },
      { role: 'user', content: 'Plan a login test.' },
    ]);
    expect(reply).toBe('done');
    expect(fake.createOptions[0]).toMatchObject({
      initialPrompts: [{ role: 'system', content: 'You are a test planner.' }],
    });
    expect(fake.prompts[0]).toEqual([{ role: 'user', content: 'Plan a login test.' }]);
    expect(fake.destroy).toHaveBeenCalledTimes(1);
  });

  it('given_a_temperature_then_it_is_sent_with_topK_and_clamped_to_the_model_maximum', async () => {
    const fake = fakeLanguageModel();
    await new ChromeBuiltinProvider(fake.api).chat([{ role: 'user', content: 'x' }], { temperature: 5 });
    expect(fake.createOptions[0]).toMatchObject({ temperature: 2, topK: 3 });
  });

  it('given_json_mode_then_the_reply_is_constrained_and_fences_are_stripped', async () => {
    const fake = fakeLanguageModel({ reply: '```json\n{"steps":[]}\n```' });
    const reply = await new ChromeBuiltinProvider(fake.api).chat([{ role: 'user', content: 'x' }], { jsonMode: true });
    expect(reply).toBe('{"steps":[]}');
  });

  it('given_an_image_part_then_it_becomes_a_blob_and_image_input_is_declared', async () => {
    const fake = fakeLanguageModel();
    await new ChromeBuiltinProvider(fake.api).chat([
      { role: 'user', content: [{ type: 'text', text: 'what is this' }, { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }] },
    ]);
    const parts = fake.prompts[0][0].content as Array<{ type: string; value: unknown }>;
    expect(parts[1].type).toBe('image');
    expect(parts[1].value).toBeInstanceOf(Blob);
    expect(JSON.stringify(fake.createOptions[0])).toContain('"type":"image"');
  });

  it('given_a_prompt_larger_than_the_window_then_the_largest_turn_is_trimmed_to_fit', async () => {
    const fake = fakeLanguageModel({ contextWindow: 1_000, tokensPerChar: 1 });
    const huge = `HEAD${'x'.repeat(5_000)}TAIL`;
    await new ChromeBuiltinProvider(fake.api).chat([{ role: 'user', content: huge }]);
    const sent = fake.prompts[0][0].content as string;
    expect(sent.length).toBeLessThanOrEqual(800);
    expect(sent.startsWith('HEAD')).toBe(true);
    expect(sent.endsWith('TAIL')).toBe(true);
    expect(sent).toContain(TRIM_MARKER.trim());
  });

  it('given_a_prompt_that_cannot_be_trimmed_to_fit_then_it_fails_clearly_and_still_destroys_the_session', async () => {
    const fake = fakeLanguageModel({ contextWindow: 10, tokensPerChar: 1 });
    await expect(
      new ChromeBuiltinProvider(fake.api).chat([{ role: 'user', content: 'x'.repeat(10_000) }])
    ).rejects.toThrow(/too large for the on-device model/);
    expect(fake.destroy).toHaveBeenCalled();
  });

  it('given_no_language_model_then_it_explains_instead_of_crashing', async () => {
    await expect(new ChromeBuiltinProvider(undefined).chat([{ role: 'user', content: 'x' }])).rejects.toThrow(
      /not available/
    );
  });

  it('given_embed_then_it_points_to_local_embeddings', async () => {
    await expect(new ChromeBuiltinProvider(undefined).embed(['x'])).rejects.toThrow(/local embeddings/);
  });
});

describe('on-device provider through the AI client', () => {
  it('given_pii_then_it_is_not_redacted_because_nothing_leaves_the_device', async () => {
    const fake = fakeLanguageModel();
    vi.stubGlobal('LanguageModel', fake.api);
    const client = createAIClient({
      provider: 'chrome-builtin', apiKey: '', model: 'gemini-nano', embeddingModel: 'local', useLocalEmbeddings: false,
    });
    await client.chat([{ role: 'user', content: 'Log in as alice@corp.example' }], { temperature: 0.7 });
    expect(fake.prompts[0][0].content).toBe('Log in as alice@corp.example');
  });

  it('given_the_on_device_provider_then_no_key_is_needed', () => {
    expect(hasAiAccess({ provider: 'chrome-builtin', apiKey: '', apiBaseUrl: undefined })).toBe(true);
  });
});

describe('checkBuiltinStatus', () => {
  it('given_no_language_model_global_then_it_reports_unavailable_with_requirements', async () => {
    const status = await checkBuiltinStatus();
    expect(status.availability).toBe('unavailable');
    expect(status.message).toMatch(/Chrome 138/);
  });

  it('given_a_downloadable_model_then_it_says_so', async () => {
    vi.stubGlobal('LanguageModel', { ...fakeLanguageModel().api, availability: vi.fn().mockResolvedValue('downloadable') });
    expect((await checkBuiltinStatus()).availability).toBe('downloadable');
  });
});

describe('helpers', () => {
  it('given_text_then_trimMiddle_keeps_head_and_tail', () => {
    const out = trimMiddle(`A${'m'.repeat(1000)}Z`, 0.2);
    expect(out.startsWith('A')).toBe(true);
    expect(out.endsWith('Z')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(201);
  });

  it('given_unfenced_json_then_stripJsonFences_leaves_it_alone', () => {
    expect(stripJsonFences('{"a":1}')).toBe('{"a":1}');
  });
});
