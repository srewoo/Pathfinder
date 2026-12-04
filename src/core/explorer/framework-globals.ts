/**
 * Read SPA-framework globals (`__NEXT_DATA__`, `__BUILD_MANIFEST`, `__NUXT__`)
 * from the page's own JavaScript world.
 *
 * The content script runs in an ISOLATED world and cannot see them. It used to
 * bridge the gap by appending an inline <script> to the page, which any page
 * with a strict Content-Security-Policy blocks — and Chrome reports every
 * blocked attempt as an extension error. The driver runs
 * `readFrameworkGlobalsInPage` with `chrome.scripting.executeScript({ world: 'MAIN' })`:
 * extension-injected functions are not subject to the page's CSP, so the read
 * works on strict apps too.
 */
import type { FrameworkGlobals } from '../../content/spa-routes';
import { createLogger } from '../../utils/logger';

const log = createLogger('framework-globals');

/**
 * Runs inside the page. Must stay self-contained: Chrome serialises the
 * function body, so it cannot reference imports or outer variables.
 */
export function readFrameworkGlobalsInPage(): FrameworkGlobals {
  const out: FrameworkGlobals = {};
  try {
    const w = window as unknown as {
      __NEXT_DATA__?: { page?: unknown };
      __BUILD_MANIFEST?: Record<string, unknown>;
      __NUXT__?: { state?: { route?: { path?: unknown } } };
    };
    if (typeof w.__NEXT_DATA__?.page === 'string') out.nextPage = w.__NEXT_DATA__.page;
    if (w.__BUILD_MANIFEST && typeof w.__BUILD_MANIFEST === 'object') out.nextRoutes = Object.keys(w.__BUILD_MANIFEST);
    const nuxtPath = w.__NUXT__?.state?.route?.path;
    if (typeof nuxtPath === 'string') out.nuxtPath = nuxtPath;
  } catch {
    // A page that throws on property access gives no globals, not an error.
  }
  return out;
}

export type FrameworkGlobalsReader = (tabId: number) => Promise<FrameworkGlobals | null>;

let reader: FrameworkGlobalsReader | null = null;

/** Registered by src/drivers/framework-globals-reader.ts; `src/core` never touches chrome.* (fix.md §2). */
export function registerFrameworkGlobalsReader(fn: FrameworkGlobalsReader | null): void {
  reader = fn;
}

/**
 * Read the globals for a tab, or null when no reader is registered or the page
 * cannot be scripted. Never throws: route detection carries on from the DOM.
 */
export async function readFrameworkGlobals(tabId: number): Promise<FrameworkGlobals | null> {
  if (!reader) return null;
  try {
    return await reader(tabId);
  } catch (err) {
    log.debug('Framework globals unavailable; using DOM routes only', err instanceof Error ? err.message : String(err));
    return null;
  }
}
