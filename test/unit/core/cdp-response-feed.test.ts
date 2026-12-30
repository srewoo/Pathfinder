import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Listener = (source: { tabId?: number }, method: string, params?: unknown) => void;
const listeners: Listener[] = [];
const sendCommand = vi.fn();

beforeEach(() => {
  listeners.length = 0;
  vi.clearAllMocks();
  sendCommand.mockResolvedValue({});
  vi.stubGlobal('chrome', {
    debugger: {
      attach: vi.fn().mockResolvedValue(undefined),
      detach: vi.fn().mockResolvedValue(undefined),
      sendCommand,
      onEvent: { addListener: (l: Listener) => listeners.push(l), removeListener: vi.fn() },
      onDetach: { addListener: vi.fn() },
    },
    tabs: { onRemoved: { addListener: vi.fn() } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const fire = (tabId: number, method: string, params: unknown) => listeners.forEach((l) => l({ tabId }, method, params));

async function captureOn(tabId: number) {
  vi.resetModules();
  const client = await import('../../../src/core/cdp/cdp-client');
  await client.attach(tabId);
  await client.startHARCapture(tabId);
  return client;
}

const exchange = (tabId: number, id: string, method: string, url: string, status: number) => {
  fire(tabId, 'Network.requestWillBeSent', { requestId: id, request: { url, method }, timestamp: 1 });
  fire(tabId, 'Network.responseReceived', { requestId: id, response: { status, statusText: '', headers: {}, mimeType: 'application/json' }, timestamp: 2 });
};

describe('response listener', () => {
  it('given_a_listener_when_a_response_is_captured_then_it_is_told_with_method_url_and_status', async () => {
    const client = await captureOn(7);
    const seen: Array<{ url: string; method: string; status: number }> = [];
    client.setResponseListener(7, (e) => seen.push({ url: e.url, method: e.method, status: e.status }));
    exchange(7, 'a', 'PUT', 'https://app.test/api/settings', 500);
    expect(seen).toEqual([{ url: 'https://app.test/api/settings', method: 'PUT', status: 500 }]);
  });

  it('given_a_response_on_another_tab_then_the_listener_is_not_told', async () => {
    const client = await captureOn(7);
    await client.startHARCapture(8);
    const seen: unknown[] = [];
    client.setResponseListener(7, (e) => seen.push(e));
    exchange(8, 'b', 'GET', 'https://app.test/x', 200);
    expect(seen).toEqual([]);
  });

  it('given_the_listener_is_removed_then_later_responses_are_not_delivered', async () => {
    const client = await captureOn(7);
    const seen: unknown[] = [];
    client.setResponseListener(7, (e) => seen.push(e));
    client.setResponseListener(7, undefined);
    exchange(7, 'c', 'POST', 'https://app.test/api/tasks', 201);
    expect(seen).toEqual([]);
  });

  it('given_a_listener_that_throws_then_capture_is_not_broken', async () => {
    const client = await captureOn(7);
    client.setResponseListener(7, () => { throw new Error('boom'); });
    exchange(7, 'd', 'POST', 'https://app.test/api/tasks', 201);
    expect(client.getHAREntries(7)).toHaveLength(1);
  });
});

describe('dialogs', () => {
  it('given_an_alert_then_it_is_always_closed_with_ok', async () => {
    const client = await captureOn(1);
    expect(client.shouldAcceptDialog('alert', false)).toBe(true);
  });
  it('given_a_confirmation_in_a_read_only_run_then_it_is_cancelled', async () => {
    const client = await captureOn(1);
    client.registerDialogHandler(1);
    sendCommand.mockClear();
    fire(1, 'Page.javascriptDialogOpening', { type: 'confirm', message: 'Delete this project?' });
    expect(sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'Page.handleJavaScriptDialog', { accept: false });
  });
  it('given_a_confirmation_in_a_run_allowed_to_write_then_it_is_accepted', async () => {
    const client = await captureOn(1);
    client.registerDialogHandler(1, { acceptConfirmations: true });
    sendCommand.mockClear();
    fire(1, 'Page.javascriptDialogOpening', { type: 'confirm', message: 'Delete this project?' });
    expect(sendCommand).toHaveBeenCalledWith({ tabId: 1 }, 'Page.handleJavaScriptDialog', { accept: true });
  });
  it('given_a_prompt_in_a_read_only_run_then_it_is_cancelled_but_leaving_a_page_is_allowed', async () => {
    const client = await captureOn(1);
    expect(client.shouldAcceptDialog('prompt', false)).toBe(false);
    expect(client.shouldAcceptDialog('beforeunload', false)).toBe(true);
  });
});
