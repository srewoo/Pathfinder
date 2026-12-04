/**
 * On-demand content script: the messenger's inject-and-retry, and the
 * registrar that keeps the registration equal to the user's grants.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../src/content/content-script.ts?script', () => ({
  default: '/assets/content-script.ts-loader-TEST.js',
}));

const { sendToContentScript, setContentScriptInjector } = await import('../../../src/messaging/messenger');
const { syncRegisteredContentScript, injectContentScript } = await import(
  '../../../src/background/content-script-registrar'
);

const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

/** chrome.tabs.sendMessage that fails with `errors` in order, then answers. */
function scriptedSendMessage(errors: string[], reply: unknown) {
  let call = 0;
  return vi.fn((_tabId: number, _msg: unknown, cb: (r: unknown) => void) => {
    const error = errors[call++];
    (chrome.runtime as { lastError?: { message: string } }).lastError = error ? { message: error } : undefined;
    cb(error ? undefined : reply);
    (chrome.runtime as { lastError?: unknown }).lastError = undefined;
  });
}

describe('sendToContentScript', () => {
  afterEach(() => setContentScriptInjector(undefined));

  it('given_a_live_receiver_then_no_injection_happens', async () => {
    chrome.tabs.sendMessage = scriptedSendMessage([], { type: 'PONG' }) as never;
    const inject = vi.fn();
    setContentScriptInjector(inject);

    await expect(sendToContentScript(1, { type: 'PING' })).resolves.toEqual({ type: 'PONG' });
    expect(inject).not.toHaveBeenCalled();
  });

  it('given_no_receiver_then_it_injects_once_and_retries_until_the_listener_appears', async () => {
    // Fails before injection, then once more while the loader is still importing.
    chrome.tabs.sendMessage = scriptedSendMessage([NO_RECEIVER, NO_RECEIVER], { type: 'PONG' }) as never;
    const inject = vi.fn().mockResolvedValue(undefined);
    setContentScriptInjector(inject);

    await expect(sendToContentScript(7, { type: 'PING' })).resolves.toEqual({ type: 'PONG' });
    expect(inject).toHaveBeenCalledTimes(1);
    expect(inject).toHaveBeenCalledWith(7);
  });

  it('given_a_failure_that_is_not_a_missing_receiver_then_it_does_not_inject', async () => {
    chrome.tabs.sendMessage = scriptedSendMessage(['No tab with id: 9.'], undefined) as never;
    const inject = vi.fn();
    setContentScriptInjector(inject);

    await expect(sendToContentScript(9, { type: 'PING' })).rejects.toThrow('No tab with id');
    expect(inject).not.toHaveBeenCalled();
  });

  it('given_injection_is_refused_then_the_refusal_surfaces', async () => {
    chrome.tabs.sendMessage = scriptedSendMessage([NO_RECEIVER], undefined) as never;
    setContentScriptInjector(vi.fn().mockRejectedValue(new Error('Cannot access contents of the page')));

    await expect(sendToContentScript(3, { type: 'PING' })).rejects.toThrow('Cannot access contents');
  });
});

describe('content script registrar', () => {
  let registered: Array<{ id: string; matches: string[]; js: string[] }>;

  beforeEach(() => {
    registered = [];
    (chrome as unknown as { permissions: unknown }).permissions = {
      getAll: vi.fn().mockResolvedValue({ origins: ['https://app.example.com/*', '<all_urls>', 'chrome://x/*'] }),
    };
    (chrome as unknown as { scripting: unknown }).scripting = {
      executeScript: vi.fn().mockResolvedValue([]),
      getRegisteredContentScripts: vi.fn(async () => registered),
      unregisterContentScripts: vi.fn(async () => { registered = []; }),
      registerContentScripts: vi.fn(async (scripts: typeof registered) => { registered = scripts; }),
    };
  });

  it('given_granted_origins_then_the_script_is_registered_for_http_origins_only', async () => {
    await syncRegisteredContentScript();
    expect(registered).toHaveLength(1);
    expect(registered[0].matches).toEqual(['https://app.example.com/*']);
    expect(registered[0].js).toEqual(['assets/content-script.ts-loader-TEST.js']);
  });

  it('given_access_revoked_then_the_registration_is_removed', async () => {
    await syncRegisteredContentScript();
    vi.mocked(chrome.permissions.getAll).mockResolvedValue({ origins: [] } as never);
    await syncRegisteredContentScript();
    expect(registered).toEqual([]);
  });

  it('given_a_tab_then_injection_targets_that_tab_with_the_built_script', async () => {
    await injectContentScript(42);
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 42 },
      files: ['assets/content-script.ts-loader-TEST.js'],
    });
  });
});
