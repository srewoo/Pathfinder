/**
 * On-demand content script.
 *
 * The manifest used to declare the content script for `<all_urls>`, so it ran —
 * network tracker included — on every page the user ever opened, Pathfinder in
 * use or not. It also undercut the extension's own permission model: host access
 * is otherwise optional and granted per app (see drivers/host-permissions.ts),
 * but a static `<all_urls>` content script is install-time access to everything.
 *
 * Now the script reaches a page in one of two ways, both scoped to origins the
 * user has explicitly granted:
 *
 *   1. **Registered** for every granted origin, so it loads automatically on each
 *      navigation inside the app under test — the same timing the static entry
 *      had, which keeps the network tracker installed from page load.
 *   2. **Injected** into a specific tab when the worker messages it and finds no
 *      listener — a tab opened before access was granted, for instance.
 *
 * Registration follows grants: adding or revoking an origin re-registers, so
 * revoking access in chrome://extensions also stops the script.
 */
import contentScriptFile from '../content/content-script.ts?script';
import { setContentScriptInjector } from '../messaging/messenger';
import { createLogger } from '../utils/logger';

const log = createLogger('content-script-registrar');

const SCRIPT_ID = 'pathfinder-content';

/** The scripting API wants a path relative to the extension root. */
const SCRIPT_PATH = contentScriptFile.replace(/^\//, '');

/** Granted http(s) origin patterns — the only places the script may run. */
async function grantedOrigins(): Promise<string[]> {
  const { origins = [] } = await chrome.permissions.getAll();
  return origins.filter((pattern) => /^https?:\/\//.test(pattern));
}

/**
 * Syncs run one at a time.
 *
 * Worker start, `onInstalled` and every permission change each ask for a sync,
 * and several arrive together at startup. Run concurrently they interleave —
 * one unregisters what another just registered, or both register and the second
 * fails on the duplicate id — and the script can end up registered for nothing.
 */
let syncQueue: Promise<void> = Promise.resolve();

/** Make the registered script's match list equal the current grants. */
export function syncRegisteredContentScript(): Promise<void> {
  syncQueue = syncQueue.then(syncOnce, syncOnce);
  return syncQueue;
}

async function syncOnce(): Promise<void> {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
    if (existing.length > 0) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    const matches = await grantedOrigins();
    if (matches.length === 0) return;
    await chrome.scripting.registerContentScripts([
      {
        id: SCRIPT_ID,
        matches,
        js: [SCRIPT_PATH],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
    log.info(`Content script registered for ${matches.length} granted origin(s)`);
  } catch (err) {
    // Not fatal: messaging falls back to per-tab injection below.
    log.warn('Could not register the content script', err);
  }
}

/** Inject into one tab's top frame. Rejects if the tab's origin is not granted. */
export async function injectContentScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId }, files: [SCRIPT_PATH] });
}

/**
 * Wire everything up. Called at the worker's top level so listeners are
 * re-attached on every worker start — registrations do not survive eviction.
 */
export function installContentScriptRegistrar(): void {
  setContentScriptInjector(injectContentScript);
  chrome.permissions.onAdded.addListener(() => void syncRegisteredContentScript());
  chrome.permissions.onRemoved.addListener(() => void syncRegisteredContentScript());
  chrome.runtime.onInstalled.addListener(() => void syncRegisteredContentScript());
  void syncRegisteredContentScript();
}
