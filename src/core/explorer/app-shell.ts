/**
 * App-shell separation.
 *
 * A global control — the top bar's "Search anything", a workspace switcher —
 * is scanned on every page, so the raw graph records it as a field of every
 * page. Generators then wrote "Rooms: search for a room using Search anything"
 * and boundary tests "on Rooms" against a field that has nothing to do with
 * Rooms, while the page's own filter was ignored.
 *
 * Landmarks cannot be relied on to find the shell: on a measured app the global
 * search sat outside any <header>/<nav>. Repetition can: the same selector on
 * most pages is the shell by definition.
 *
 * This is a read projection for generation. The explorer keeps the raw graph,
 * so re-exploration is unaffected.
 */

import type { FormField, InteractionGraph } from '../../storage/schemas';

/** A field must repeat on at least this many pages to be shell… */
export const SHELL_MIN_PAGES = 3;
/** …and on at least this share of the pages that have any form field. */
export const SHELL_MIN_SHARE = 0.6;

export function separateAppShell(graph: InteractionGraph): InteractionGraph;
export function separateAppShell(graph: InteractionGraph | undefined): InteractionGraph | undefined;
export function separateAppShell(graph: InteractionGraph | undefined): InteractionGraph | undefined {
  if (!graph) return graph;

  const pagesWithFields = graph.nodes.filter((n) => (n.formFields?.length ?? 0) > 0);
  const counts = new Map<string, { field: FormField; pages: number }>();
  for (const node of pagesWithFields) {
    for (const selector of new Set(node.formFields!.map((f) => f.selector))) {
      const entry = counts.get(selector);
      if (entry) entry.pages++;
      else counts.set(selector, { field: node.formFields!.find((f) => f.selector === selector)!, pages: 1 });
    }
  }

  const threshold = Math.max(SHELL_MIN_PAGES, Math.ceil(pagesWithFields.length * SHELL_MIN_SHARE));
  const shell = [...counts.values()].filter((c) => c.pages >= threshold).map((c) => c.field);
  if (shell.length === 0) return graph;

  const shellSelectors = new Set(shell.map((f) => f.selector));
  return {
    ...graph,
    shellFields: shell,
    nodes: graph.nodes.map((node) => {
      if (!node.formFields) return node;
      const own = node.formFields.filter((f) => !shellSelectors.has(f.selector));
      return { ...node, formFields: own.length > 0 ? own : undefined };
    }),
  };
}

/**
 * The shell fields as prompt lines, stated once and explicitly NOT tied to any
 * page, so a model can still use them (e.g. navigate via global search) without
 * writing page tests against them.
 */
export function describeShellFields(graph: InteractionGraph): string[] {
  if (!graph.shellFields?.length) return [];
  return [
    '',
    '### Global (app shell) fields — present on most pages, NOT part of any one page:',
    '(Do not write tests for a specific page against these; they belong to the app shell.)',
    ...graph.shellFields.map((f) => {
      const label = f.label || f.placeholder || f.name || f.type;
      const max = f.maxLength !== undefined ? `, maxLength=${f.maxLength}` : '';
      return `  - ${label} [${f.type}] selector="${f.selector}"${max}`;
    }),
  ];
}
