import type { BackgroundMessage, ContentScriptMessage, SidebarMessage } from './messages';
import { createLogger } from '../utils/logger';

const log = createLogger('messenger');

const CONTENT_SCRIPT_TIMEOUT_MS = 12000;

export async function sendToBackground<T = unknown>(message: BackgroundMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response: T) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

/**
 * How a tab without the content script gets one. Registered by the service
 * worker (background/content-script-registrar.ts); a port rather than an import
 * so this module stays loadable from the side panel and from tests, where the
 * built script path does not exist.
 */
type ContentScriptInjector = (tabId: number) => Promise<void>;
let injector: ContentScriptInjector | undefined;

export function setContentScriptInjector(fn: ContentScriptInjector | undefined): void {
  injector = fn;
}

/** Chrome's wording when a tab has no listener — the script is simply absent. */
function isMissingReceiver(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Receiving end does not exist|Could not establish connection/i.test(message);
}

/**
 * Send a message to the content script, injecting it first if the tab has none.
 *
 * The script is no longer declared for every site, so "no receiver" is now an
 * expected state rather than a failure: inject once and retry once. A tab whose
 * origin is not granted rejects the injection, and that error is surfaced as is.
 */
export async function sendToContentScript<T = unknown>(
  tabId: number,
  message: ContentScriptMessage,
  timeoutMs = CONTENT_SCRIPT_TIMEOUT_MS
): Promise<T> {
  try {
    return await sendOnce<T>(tabId, message, timeoutMs);
  } catch (err) {
    if (!injector || !isMissingReceiver(err)) throw err;
    await injector(tabId);
    return sendAfterInjection<T>(tabId, message, timeoutMs);
  }
}

/** Delays between retries while an injected script finishes loading. */
const POST_INJECT_BACKOFF_MS = [50, 100, 200, 400, 800] as const;

/**
 * The injected loader imports the real script asynchronously, so the listener
 * can appear a moment after `executeScript` resolves. Retry only the
 * "no receiver yet" case, with a short bounded backoff; anything else is real.
 */
async function sendAfterInjection<T>(
  tabId: number,
  message: ContentScriptMessage,
  timeoutMs: number
): Promise<T> {
  for (const delay of POST_INJECT_BACKOFF_MS) {
    try {
      return await sendOnce<T>(tabId, message, timeoutMs);
    } catch (err) {
      if (!isMissingReceiver(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return sendOnce<T>(tabId, message, timeoutMs);
}

/**
 * Send a message to the content script with a timeout guard.
 * If the content script is not injected (e.g. during navigation, on chrome://
 * pages, or restricted domains) the promise rejects with a clear error instead
 * of hanging indefinitely.
 */
async function sendOnce<T>(
  tabId: number,
  message: ContentScriptMessage,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const messagePromise = new Promise<T>((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response: T) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Content script did not respond within ${timeoutMs}ms`)),
      timeoutMs
    );
  });

  // The timer is cleared either way, so a fast reply no longer leaves a
  // pending timeout holding the worker for up to twelve seconds.
  return Promise.race([messagePromise, timeoutPromise]).finally(() => clearTimeout(timer));
}

/**
 * Ping the content script to verify it is alive and ready to receive messages.
 * Returns true if the content script responded, false otherwise.
 */
export async function pingContentScript(tabId: number): Promise<boolean> {
  try {
    const response = await sendToContentScript<{ type: string }>(tabId, { type: 'PING' }, 3000);
    return response?.type === 'PONG';
  } catch (err) {
    // The reason matters: "not granted", "no injector" and "script failed to
    // load" all used to surface as the same "cannot reach the page" message.
    log.warn(`Content script on tab ${tabId} did not answer`, { injectorSet: Boolean(injector), err });
    return false;
  }
}

export async function getActiveTabId(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab found');
  return tab.id;
}

export function broadcastToSidebar(message: SidebarMessage): void {
  chrome.runtime.sendMessage(message).catch(() => {
    // Sidebar may not be open; ignore
  });
}
