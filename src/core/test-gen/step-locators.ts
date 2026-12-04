/**
 * Per-step locators for generated tests.
 *
 * A generated test kept its locators only inside step prose ("Type … into the
 * input[…] field"), so every run re-derived them through the LLM. A locator
 * stored per step, aligned with `steps`, is something the planner can pin and a
 * reader can see. Only selectors captured during exploration qualify: a
 * selector the model invented is exactly what this exists to keep out.
 */

import type { InteractionGraph } from '../../storage/schemas';

/** Every selector exploration actually observed on the app. */
export function knownSelectors(graph: InteractionGraph | undefined): Set<string> {
  const known = new Set<string>();
  if (!graph) return known;
  const add = (s: string | undefined) => {
    if (s) known.add(s);
  };
  for (const f of graph.shellFields ?? []) add(f.selector);
  for (const node of graph.nodes) {
    for (const f of node.formFields ?? []) add(f.selector);
    for (const m of node.modals ?? []) {
      add(m.triggerSelector);
      for (const f of m.formFields ?? []) add(f.selector);
    }
    for (const r of node.revealedForms ?? []) {
      add(r.triggerSelector);
      for (const f of r.formFields ?? []) add(f.selector);
    }
    for (const o of node.formOutcomes ?? []) {
      add(o.submitSelector);
      for (const e of o.errorSelectors ?? []) add(e);
    }
  }
  for (const e of graph.edges) add(e.selector);
  return known;
}

/** CSS.escape writes a space as "\ "; prose copies of a selector may carry either form. */
function unescape(s: string): string {
  return s.replace(/\\(.)/g, '$1');
}

/**
 * For each step, the captured selector its text quotes, or null.
 * The longest match wins so `button.submit` beats a bare `button`.
 */
export function locatorsFromText(steps: readonly string[], known: ReadonlySet<string>): (string | null)[] {
  const candidates = [...known].sort((a, b) => b.length - a.length).map((s) => [s, unescape(s)] as const);
  return steps.map((step) => {
    const text = unescape(step);
    // Short generic selectors ("a", "button") would match ordinary prose.
    const hit = candidates.find(([, plain]) => plain.length > 3 && text.includes(plain));
    return hit ? hit[0] : null;
  });
}

/** Steps for a prompt, each followed by its pinned locator when one is known. */
export function renderStepsWithLocators(
  steps: readonly string[],
  locators: readonly (string | null)[] | undefined
): string[] {
  if (!locators) return [...steps];
  return steps.map((s, i) => (locators[i] ? `${s}  [locator: ${locators[i]}]` : s));
}

/** True when at least one step has a locator worth storing. */
export function hasAnyLocator(locators: readonly (string | null)[]): boolean {
  return locators.some((l) => l !== null);
}
