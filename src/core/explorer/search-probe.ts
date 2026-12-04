/**
 * Search probing: type a query into each search field and record what happens.
 *
 * Exploration recorded search boxes as form fields and never used them, so test
 * generation had to guess whether a search filters a list, shows "No results",
 * or navigates. One probe per field answers that from the app itself.
 *
 * Safe in read-only runs: a search issues reads (GET, or GraphQL queries, which
 * the safety policy allows). The field is cleared and any popup dismissed
 * afterwards, so later steps on the page see it as it was.
 */
import type { FormField, SearchProbe } from '../../storage/schemas';
import { createLogger } from '../../utils/logger';

const log = createLogger('search-probe');

/** Used when the page offers no text to build a realistic query from. */
const FALLBACK_QUERY = 'test';

const SEARCH_HINT = /\b(search|filter|find|lookup|query)\b/i;
const NON_SEARCH_TYPES = new Set(['email', 'password', 'number', 'date', 'datetime-local', 'time', 'tel', 'url', 'checkbox', 'radio', 'file', 'range', 'color']);

export function isSearchField(f: FormField): boolean {
  if (NON_SEARCH_TYPES.has(f.type)) return false;
  if (f.type === 'search') return true;
  if (f.name && /^(q|query|search|filter|keyword|term)s?$/i.test(f.name)) return true;
  return SEARCH_HINT.test(`${f.placeholder ?? ''} ${f.label ?? ''}`);
}

/** Observable page state compared before and after typing. */
export interface PageMeasure {
  /** Visible data rows (table/grid/list items). */
  rows: number;
  url: string;
  /** A visible "no results"-style message, if any. */
  emptyText?: string;
}

export interface SearchProbeDeps {
  /** A query drawn from text already visible (e.g. the first row's first word). */
  pickQuery(): Promise<string>;
  type(selector: string, value: string, description: string): Promise<void>;
  clear(selector: string, description: string): Promise<void>;
  /** Dismiss a results popup / overlay (Escape). */
  escape(): Promise<void>;
  measure(): Promise<PageMeasure>;
  settle(): Promise<void>;
}

function outcomeOf(before: PageMeasure, after: PageMeasure): SearchProbe['outcome'] {
  if (after.url !== before.url) return 'navigated';
  if (after.emptyText && !before.emptyText) return 'empty-state';
  if (after.rows < before.rows) return 'narrowed';
  return 'unchanged';
}

/**
 * Probe each search field once per run. `probed` is shared across pages, so an
 * app-shell search present on every page is exercised a single time.
 */
export async function probeSearchFields(
  fields: readonly FormField[],
  probed: Set<string>,
  deps: SearchProbeDeps
): Promise<SearchProbe[]> {
  const results: SearchProbe[] = [];
  for (const field of fields.filter(isSearchField)) {
    if (probed.has(field.selector)) continue;
    probed.add(field.selector);
    const label = field.label || field.placeholder || field.name || field.selector;

    const query = (await deps.pickQuery().catch(() => '')).trim() || FALLBACK_QUERY;
    let before: PageMeasure;
    try {
      before = await deps.measure();
      await deps.type(field.selector, query, `Explore: search "${label}" for "${query}"`);
    } catch (err) {
      log.debug(`Search probe skipped for ${field.selector}`, err);
      continue;
    }
    await deps.settle();
    const after = await deps.measure().catch(() => before);

    // Restore before recording: a filtered list would change every later step.
    try {
      await deps.clear(field.selector, `Explore: clear "${label}"`);
      await deps.escape();
      await deps.settle();
    } catch (err) {
      log.warn(`Could not clear search "${label}" (${field.selector}) — later steps may see filtered results.`, err);
    }

    const probe: SearchProbe = {
      fieldSelector: field.selector,
      fieldLabel: label,
      query,
      outcome: outcomeOf(before, after),
      rowsBefore: before.rows,
      rowsAfter: after.rows,
      ...(after.emptyText ? { emptyText: after.emptyText } : {}),
    };
    log.info(`Search "${label}" with "${query}": ${probe.outcome} (rows ${probe.rowsBefore}→${probe.rowsAfter})`);
    results.push(probe);
  }
  return results;
}

/**
 * Page-side expression measuring rows, URL and an empty-state message, plus a
 * query candidate. Evaluated through the explorer's `evaluateInTab` port.
 */
export const MEASURE_EXPR = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const rows = [...document.querySelectorAll('tbody tr, [role="row"]:not(:has([role="columnheader"])), [role="listitem"]')].filter(vis);
  const EMPTY = /\\b(no (results|records|data|matches|items)( found)?|nothing (found|to show|matches)|0 results)\\b/i;
  let emptyText;
  for (const el of document.querySelectorAll('p, span, div, h1, h2, h3, h4, td')) {
    if (el.childElementCount > 2) continue;
    const t = (el.textContent || '').trim();
    if (t.length > 0 && t.length < 80 && EMPTY.test(t) && vis(el)) { emptyText = t; break; }
  }
  const firstCell = rows.map((r) => (r.querySelector('td, [role="cell"], [role="gridcell"]') || r).textContent || '').find((t) => /[A-Za-z]{3,}/.test(t));
  const query = firstCell ? (firstCell.trim().match(/[A-Za-z][A-Za-z0-9]{2,}/) || [''])[0] : '';
  return { rows: rows.length, url: location.href, emptyText, query };
})()`;
