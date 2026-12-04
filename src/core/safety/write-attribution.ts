/**
 * Attribute write requests in the mutation ledger to the click that caused them.
 *
 * The ledger counted refused writes per run ("refused 14 requests"), which says
 * that something tried to write but not WHAT. Knowing that "Clone" issues
 * `POST …/graphql (cloneRoom)` is what lets test generation treat Clone as a
 * mutation rather than a harmless click.
 */
import type { LedgerEntry } from './mutation-ledger';
import { stripQuery } from './mutation-ledger';
import { isMutating } from './origin-policy';

/**
 * Writes `tabId` issued within [from, to]. Exploration runs several tabs against
 * one ledger, so the tab filter is what keeps a concurrent tab's write from
 * being pinned on this click. Refused navigations and reads are not writes.
 */
export function writesDuring(
  entries: readonly LedgerEntry[],
  tabId: number,
  from: number,
  to: number
): LedgerEntry[] {
  return entries.filter(
    (e) => e.tabId === tabId && e.at >= from && e.at <= to && isMutating(e.method)
  );
}

/** `METHOD origin/path (operation)` — query strings can carry tokens, so never included. */
export function describeWrite(e: LedgerEntry): string {
  return `${e.method.toUpperCase()} ${stripQuery(e.url)}${e.operation ? ` (${e.operation})` : ''}`;
}
