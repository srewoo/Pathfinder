import { HelpCircle, Shield } from 'lucide-react';

function openExtensionPage(filename: string) {
  chrome.tabs.create({ url: chrome.runtime.getURL(filename) });
}

// Pinned panel chrome: the scroll region ends at its top edge, and declaring it
// sticky says so, so nothing treats rows scrolled beneath it as covered.
export function Footer() {
  return (
    <footer className="sticky bottom-0 z-[200] flex items-center justify-center gap-5 px-3 py-0.5 border-t border-border bg-surface shrink-0">
      <button
        onClick={() => openExtensionPage('help.html')}
        className="flex items-center gap-1 h-8 px-2 rounded text-2xs text-text-muted hover:text-text-primary active:text-text-primary transition-colors"
      >
        <HelpCircle size={14} aria-hidden="true" />
        Help
      </button>
      <button
        onClick={() => openExtensionPage('privacypolicy.html')}
        className="flex items-center gap-1 h-8 px-2 rounded text-2xs text-text-muted hover:text-text-primary active:text-text-primary transition-colors"
      >
        <Shield size={14} aria-hidden="true" />
        Privacy policy
      </button>
    </footer>
  );
}
