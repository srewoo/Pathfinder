/**
 * Numbered element index for LLM element selection.
 *
 * Asking a model to write a CSS selector invites invention: it guesses an id or
 * class that reads plausibly but does not exist. Asking it to pick `[n]` from a
 * numbered list removes that failure mode — the selector comes from the content
 * script's own scan, so it is real by construction. An out-of-range index is the
 * only way to be wrong, and that is detectable without touching the page.
 *
 * The resolved value is still the element's CSS selector, so a plan produced this
 * way replays, caches, heals and exports exactly like any other plan.
 */

import type { InteractiveElement } from '../../storage/schemas';

/** Keeps the list within a few thousand tokens on dense pages. */
export const MAX_INDEXED_ELEMENTS = 200;

const MAX_LABEL_LENGTH = 60;

export interface IndexedElement {
  /** 1-based; 0 is never valid so a defaulted number cannot hit a real element. */
  readonly index: number;
  readonly selector: string;
  readonly element: InteractiveElement;
}

export function buildElementIndex(
  elements: readonly InteractiveElement[],
  max = MAX_INDEXED_ELEMENTS
): IndexedElement[] {
  const seen = new Set<string>();
  const out: IndexedElement[] = [];
  for (const element of elements) {
    if (out.length >= max) break;
    // Every scanned element is rendered; `visible` only means "in the viewport",
    // and the driver scrolls an off-screen target into view before acting.
    if (!element.selector || seen.has(element.selector)) continue;
    seen.add(element.selector);
    out.push({ index: out.length + 1, selector: element.selector, element });
  }
  return out;
}

export function serializeElementIndex(index: readonly IndexedElement[], baseUrl?: string): string {
  if (index.length === 0) return '(no interactive elements found)';
  const base = parseUrl(baseUrl);
  return index.map((entry) => describe(entry, base)).join('\n');
}

export function resolveElementIndex(
  index: readonly IndexedElement[],
  n: number
): string | undefined {
  if (!Number.isInteger(n) || n < 1) return undefined;
  return index[n - 1]?.selector;
}

function describe({ index, element: e }: IndexedElement, base: URL | undefined): string {
  const tag = e.tag.toLowerCase();
  const label = clean(e.ariaLabel) || clean(e.label) || clean(e.text);
  const parts = [`[${index}]`, `<${tag}>`];
  if (label) parts.push(quote(label));
  if (e.role) parts.push(`role=${e.role}`);
  // A button's implicit type is noise; an input's type says what it accepts.
  if (e.type && !(tag === 'button' && e.type === 'submit')) parts.push(`type=${e.type}`);
  if (e.name) parts.push(`name=${e.name}`);
  if (e.placeholder) parts.push(`placeholder=${quote(clean(e.placeholder))}`);
  if (e.testId) parts.push(`testid=${e.testId}`);
  if (e.href) parts.push(`href=${shortHref(e.href, base)}`);
  if (!label && e.iconClasses?.length) parts.push(`icon=${e.iconClasses.join(',')}`);
  if (e.nearText) parts.push(`near=${quote(clean(e.nearText))}`);
  if (e.disabled) parts.push('disabled');
  if (!e.visible) parts.push('offscreen');
  return parts.join(' ');
}

function quote(s: string): string {
  return `"${s.replace(/"/g, '\\"')}"`;
}

function parseUrl(raw: string | undefined): URL | undefined {
  if (!raw) return undefined;
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

/** Same page → `#hash`; same origin → path; elsewhere → absolute. Saves tokens on link-heavy pages. */
function shortHref(href: string, base: URL | undefined): string {
  const url = parseUrl(href);
  if (!url || !base || url.origin !== base.origin) return href;
  if (url.pathname === base.pathname && url.search === base.search && url.hash) return url.hash;
  return `${url.pathname}${url.search}${url.hash}`;
}

function clean(value: string | undefined): string {
  if (!value) return '';
  const collapsed = value.replace(/\s+/g, ' ').trim();
  return collapsed.length > MAX_LABEL_LENGTH ? `${collapsed.slice(0, MAX_LABEL_LENGTH - 1)}…` : collapsed;
}
