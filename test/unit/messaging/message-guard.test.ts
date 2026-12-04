import { describe, it, expect } from 'vitest';
import { guardBackgroundMessage, isTrustedSender } from '../../../src/messaging/message-guard';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';
const PANEL = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/src/sidepanel/index.html` };

describe('isTrustedSender', () => {
  it('given_the_side_panel_then_it_is_trusted', () => {
    expect(isTrustedSender(PANEL, EXT_ID)).toBe(true);
  });

  it('given_a_content_script_of_this_extension_then_it_is_refused', () => {
    // Same extension id, but running inside a web page: exactly the sender a
    // compromised renderer would present.
    const contentScript = { id: EXT_ID, url: 'https://evil.example/page', tab: { id: 7 } };
    expect(isTrustedSender(contentScript, EXT_ID)).toBe(false);
  });

  it('given_another_extension_then_it_is_refused', () => {
    expect(isTrustedSender({ id: 'other', url: 'chrome-extension://other/x.html' }, EXT_ID)).toBe(false);
  });

  it('given_an_extension_page_url_from_another_id_then_it_is_refused', () => {
    expect(isTrustedSender({ id: EXT_ID, url: 'chrome-extension://other/x.html' }, EXT_ID)).toBe(false);
  });

  it('given_no_url_then_it_is_refused', () => {
    expect(isTrustedSender({ id: EXT_ID }, EXT_ID)).toBe(false);
  });

  it('given_an_empty_extension_id_then_nothing_is_trusted', () => {
    expect(isTrustedSender({ id: '', url: 'chrome-extension:///x' }, '')).toBe(false);
  });
});

describe('guardBackgroundMessage', () => {
  it('given_a_valid_panel_command_then_it_passes_through_unchanged', () => {
    const result = guardBackgroundMessage({ type: 'RUN_TEST', payload: { testCaseId: 'tc-1' } }, PANEL, EXT_ID);
    expect(result).toEqual({ ok: true, message: { type: 'RUN_TEST', payload: { testCaseId: 'tc-1' } } });
  });

  it('given_a_valid_command_from_a_content_script_then_it_is_rejected_before_parsing', () => {
    const result = guardBackgroundMessage({ type: 'CLEAR_ALL_DATA' }, { ...PANEL, tab: { id: 1 } }, EXT_ID);
    expect(result.ok).toBe(false);
  });

  it('given_an_unknown_type_then_it_is_rejected', () => {
    expect(guardBackgroundMessage({ type: 'DROP_TABLES' }, PANEL, EXT_ID).ok).toBe(false);
  });

  it('given_an_unknown_field_then_it_is_rejected', () => {
    const result = guardBackgroundMessage(
      { type: 'RUN_TEST', payload: { testCaseId: 'tc-1', extra: true } },
      PANEL,
      EXT_ID
    );
    expect(result.ok).toBe(false);
  });

  it.each([
    ['javascript: url', { type: 'START_CRAWL', payload: { url: 'javascript:alert(1)' } }],
    ['file: url', { type: 'REEXPLORE_PAGE', payload: { url: 'file:///etc/passwd' } }],
    ['non-numeric depth', { type: 'START_EXPLORATION', payload: { depth: '5' } }],
    ['out-of-range concurrency', { type: 'RUN_ALL_TESTS', payload: { concurrency: 1000 } }],
    ['missing payload', { type: 'GENERATE_TESTS' }],
    ['bad provider', { type: 'LIST_MODELS', payload: { provider: 'evil', apiKey: '' } }],
    ['non-object', 'CLEAR_ALL_DATA'],
  ])('given_%s_then_it_is_rejected', (_label, raw) => {
    expect(guardBackgroundMessage(raw, PANEL, EXT_ID).ok).toBe(false);
  });

  it('given_an_optional_payload_omitted_then_it_is_accepted', () => {
    expect(guardBackgroundMessage({ type: 'RUN_ALL_TESTS' }, PANEL, EXT_ID).ok).toBe(true);
  });

  it('given_a_rejection_then_the_error_does_not_echo_the_payload', () => {
    const secret = 'sk-live-should-not-appear';
    const result = guardBackgroundMessage(
      { type: 'LIST_MODELS', payload: { provider: 'nope', apiKey: secret } },
      PANEL,
      EXT_ID
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).not.toContain(secret);
  });
});
