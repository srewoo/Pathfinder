/**
 * Prompt lines for what exploration OBSERVED on a page by acting on it: what a
 * search query did, and which controls issue writes. Facts, not inferences, so
 * test generation can assert real behaviour and treat write controls as
 * mutations instead of guessing.
 */
import type { PageNode, SearchProbe } from '../../storage/schemas';

function describeSearch(p: SearchProbe): string {
  const head = `    · "${p.fieldLabel}" [${p.fieldSelector}] with "${p.query}" → `;
  switch (p.outcome) {
    case 'narrowed':
      return `${head}narrowed the list (${p.rowsBefore} → ${p.rowsAfter} rows)`;
    case 'empty-state':
      return `${head}showed "${p.emptyText ?? 'no results'}"`;
    case 'navigated':
      return `${head}navigated to a results page`;
    default:
      return `${head}no visible change (${p.rowsBefore} rows)`;
  }
}

export function describePageObservations(node: PageNode): string[] {
  const lines: string[] = [];
  if (node.searchProbes?.length) {
    lines.push('  Search behaviour (observed):', ...node.searchProbes.map(describeSearch));
  }
  if (node.writeControls?.length) {
    const refusedOnly = node.writeControls.every((w) => w.outcome === 'refused');
    lines.push(
      refusedOnly
        ? '  Controls that WRITE (blocked in read-only exploration; treat as mutations):'
        : '  Controls that WRITE (treat as mutations):',
      ...node.writeControls.map((w) => `    · "${w.label}" [${w.selector}] → ${w.requests.join(', ')}`)
    );
  }
  return lines;
}
