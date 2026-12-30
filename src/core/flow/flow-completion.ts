/**
 * Complete a learnt flow that fills a form and then stops.
 *
 * A model describing "update profile details" often lists the fields and leaves
 * out the click that saves them. The projected test then types into the form and
 * ends, proving nothing. The graph knows which page those fields belong to and
 * which control on it submits, so the missing step is added from observation,
 * not invented. A verify step follows only when the outcome was observed too.
 */
import type { FlowStep, InteractionGraph, PageNode } from '../../storage/schemas';
import { isSessionEndingUrl } from '../explorer/danger-heuristics';

const FILL = new Set(['type', 'fill', 'select', 'check', 'uncheck']);
const COMMIT = new Set(['click', 'submit', 'press_key']);
const SUBMIT_LABEL = /\b(save|submit|create|add|update|apply|confirm|continue|register|sign\s?up|sign\s?in|log\s?in|done|finish)\b/i;
const NOT_SUBMIT_LABEL = /\b(cancel|close|back|delete|remove|reset|clear|new|open)\b/i;

interface SubmitControl {
  selector: string;
  label: string;
}

/** The control on `node` that submits its form, from what exploration recorded. */
export function submitControlFor(node: PageNode): SubmitControl | undefined {
  const observed = node.formOutcomes?.find((o) => o.submitSelector)?.submitSelector;
  const actions = node.actions ?? [];
  if (observed) {
    const match = actions.find((a) => a.selector === observed);
    return { selector: observed, label: match?.label || 'Submit' };
  }
  const candidate = actions.find(
    (a) => a.kind === 'action' && SUBMIT_LABEL.test(a.label) && !NOT_SUBMIT_LABEL.test(a.label)
  );
  return candidate ? { selector: candidate.selector, label: candidate.label } : undefined;
}

/** The page whose form the flow's fill steps belong to. */
function nodeForFills(steps: readonly FlowStep[], graph: InteractionGraph): PageNode | undefined {
  const selectors = new Set(steps.filter((s) => FILL.has(s.action) && s.selector).map((s) => s.selector!));
  if (selectors.size === 0) return undefined;
  let best: { node: PageNode; hits: number } | undefined;
  for (const node of graph.nodes) {
    if (node.isErrorPage || isSessionEndingUrl(node.url)) continue;
    const fields = [
      ...(node.formFields ?? []),
      ...(node.modals ?? []).flatMap((m) => m.formFields ?? []),
      ...(node.revealedForms ?? []).flatMap((m) => m.formFields ?? []),
    ];
    const hits = fields.filter((f) => selectors.has(f.selector)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { node, hits };
  }
  return best?.node;
}

/**
 * Append the submit click and a verify step when a flow fills fields and never
 * commits them. Returns the steps unchanged when it already commits, fills
 * nothing, or the graph does not know how the form is submitted.
 */
export function completeFormFlow(steps: readonly FlowStep[], graph: InteractionGraph | undefined): FlowStep[] {
  const ordered = [...steps].sort((a, b) => a.order - b.order);
  if (!graph) return ordered;

  let lastFill = -1;
  ordered.forEach((s, i) => {
    if (FILL.has(s.action)) lastFill = i;
  });
  if (lastFill === -1) return ordered;
  if (ordered.slice(lastFill + 1).some((s) => COMMIT.has(s.action))) return ordered;

  const node = nodeForFills(ordered, graph);
  const submit = node ? submitControlFor(node) : undefined;
  if (!submit) return ordered;

  const outcome = node?.formOutcomes?.find((o) => o.result === 'success' && o.resultMessage)?.resultMessage;
  const head = ordered.slice(0, lastFill + 1);
  const tail = ordered.slice(lastFill + 1);
  const completed: FlowStep[] = [
    ...head,
    {
      order: 0,
      action: 'click',
      target: submit.label,
      selector: submit.selector,
      description: `Click "${submit.label}" to save`,
      expectedOutcome: outcome ? `"${outcome}" is shown` : 'The change is saved and confirmed',
    },
    ...tail,
  ];
  // A verify step is added only for a message exploration actually saw. With no
  // observed outcome the check is written at run time, from what the submit is
  // seen to do (planner/observed-outcome.ts) — never guessed here.
  if (outcome && !tail.some((s) => s.action === 'verify' || s.action === 'assert')) {
    completed.push({
      order: 0,
      action: 'verify',
      target: outcome,
      description: `Verify "${outcome}" is shown`,
      expectedOutcome: `"${outcome}" is shown`,
    });
  }
  return completed.map((s, i) => ({ ...s, order: i + 1 }));
}

/** The absolute URL a navigate step names, wherever the step carries it. */
export function urlOfNavigateStep(step: FlowStep): string | undefined {
  for (const text of [step.value, step.target, step.description]) {
    const match = /https?:\/\/[^\s"'<>)]+/i.exec(text ?? '');
    if (match) return match[0].replace(/[.,;]+$/, '');
  }
  return undefined;
}
