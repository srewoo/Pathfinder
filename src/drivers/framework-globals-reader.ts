/**
 * Chrome implementation of the framework-globals port: runs the reader in the
 * page's MAIN world, where `__NEXT_DATA__` and friends live. Functions injected
 * this way are exempt from the page's Content-Security-Policy, unlike the
 * inline <script> the content script used to append.
 */
import {
  readFrameworkGlobalsInPage,
  registerFrameworkGlobalsReader,
} from '../core/explorer/framework-globals';
import type { FrameworkGlobals } from '../content/spa-routes';

export async function readFrameworkGlobalsViaScripting(tabId: number): Promise<FrameworkGlobals | null> {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: readFrameworkGlobalsInPage,
  });
  return (injection?.result as FrameworkGlobals | undefined) ?? null;
}

// Register with the core port so `src/core` never imports this module (fix.md §2).
registerFrameworkGlobalsReader(readFrameworkGlobalsViaScripting);
