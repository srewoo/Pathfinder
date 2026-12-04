/**
 * The privacy controls on the real AI client: redaction on the wire, restoration
 * in the reply, and the gateway override. The provider classes are exercised
 * for real; only `fetch` is replaced, so the assertions are about the bytes that
 * would actually leave the browser.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createAIClient, type AIClientConfig } from '../../../src/core/ai/ai-client';
import { resolveBaseUrl } from '../../../src/core/ai/base-url';
import { aiConfigFromSettings, hasAiAccess } from '../../../src/core/ai/client-from-settings';
import { clearResponseCache } from '../../../src/core/ai/response-cache';
import type { Settings } from '../../../src/storage/schemas';

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function stubOpenAIReply(content: string): Captured[] {
  const calls: Captured[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }));
  return calls;
}

const BASE: AIClientConfig = {
  provider: 'openai',
  apiKey: 'sk-test-key-123',
  model: 'gpt-4.1-mini',
  embeddingModel: 'text-embedding-3-small',
  useLocalEmbeddings: false,
};

describe('AI client privacy', () => {
  beforeEach(() => clearResponseCache());
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('given_default_config_then_pii_never_reaches_the_provider_and_the_reply_is_restored', async () => {
    const calls = stubOpenAIReply('Type [EMAIL_1] into the field');
    const client = createAIClient(BASE);
    const reply = await client.chat([{ role: 'user', content: 'Log in as alice@corp.example' }], { temperature: 0.7 });

    expect(calls[0].body).not.toContain('alice@corp.example');
    expect(calls[0].body).toContain('[EMAIL_1]');
    expect(reply).toBe('Type alice@corp.example into the field');
  });

  it('given_redaction_disabled_then_text_is_sent_verbatim', async () => {
    const calls = stubOpenAIReply('ok');
    await createAIClient({ ...BASE, redactPii: false }).chat(
      [{ role: 'user', content: 'alice@corp.example' }],
      { temperature: 0.7 }
    );
    expect(calls[0].body).toContain('alice@corp.example');
  });

  it('given_a_multipart_message_then_text_parts_are_redacted_and_images_untouched', async () => {
    const calls = stubOpenAIReply('ok');
    await createAIClient(BASE).chat(
      [{ role: 'user', content: [
        { type: 'text', text: 'card 4111111111111111' },
        { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
      ] }],
      { temperature: 0.7 }
    );
    expect(calls[0].body).not.toContain('4111111111111111');
    expect(calls[0].body).toContain('iVBORw0KGgo=');
  });

  it('given_a_gateway_and_no_key_then_requests_go_to_the_gateway_without_auth', async () => {
    const calls = stubOpenAIReply('ok');
    await createAIClient({ ...BASE, apiKey: '', baseUrl: 'https://llm.corp.example/v1/' }).chat(
      [{ role: 'user', content: 'hi' }],
      { temperature: 0.7 }
    );
    expect(calls[0].url).toBe('https://llm.corp.example/v1/chat/completions');
    expect(calls[0].headers).not.toHaveProperty('Authorization');
  });
});

describe('resolveBaseUrl', () => {
  it.each([
    [undefined, 'https://api.example/v1'],
    ['', 'https://api.example/v1'],
    ['https://gw.corp/v1/', 'https://gw.corp/v1'],
    ['http://localhost:8080/v1', 'http://localhost:8080/v1'],
  ])('given_%s_then_resolves_to_%s', (input, expected) => {
    expect(resolveBaseUrl(input, 'https://api.example/v1')).toBe(expected);
  });

  it.each(['http://gw.corp/v1', 'ftp://gw.corp', 'not a url'])('given_%s_then_it_throws', (input) => {
    expect(() => resolveBaseUrl(input, 'https://api.example/v1')).toThrow();
  });
});

describe('client-from-settings', () => {
  const settings = {
    provider: 'anthropic', apiKey: '', model: 'm', embeddingModel: 'e', useLocalEmbeddings: true,
  } as Settings;

  it('given_neither_key_nor_gateway_then_there_is_no_access', () => {
    expect(hasAiAccess(settings)).toBe(false);
  });

  it('given_only_a_gateway_then_there_is_access', () => {
    expect(hasAiAccess({ ...settings, apiBaseUrl: 'https://gw.corp/v1' })).toBe(true);
  });

  it('given_unset_redaction_then_the_config_defaults_it_on', () => {
    expect(aiConfigFromSettings(settings).redactPii).toBe(true);
    expect(aiConfigFromSettings({ ...settings, redactPii: false }).redactPii).toBe(false);
  });
});
