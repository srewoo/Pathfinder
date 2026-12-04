/**
 * Parsing and target resolution for the interactive planner's per-step reply.
 *
 * Kept apart from the planning loop so the loop reads as control flow only.
 */

import type { ExecutionStep, ActionType, AssertType } from '../../storage/schemas';
import { resolveElementIndex, type IndexedElement } from './element-index';

export interface ParsedAction {
  action: ActionType;
  selector?: string;
  /** Element number from the indexed list (indexed mode only). */
  index?: number;
  value?: string;
  description: string;
  assertType?: AssertType;
  assertExpected?: string;
  key?: string;
  isDone: boolean;
}

export function parseNextAction(raw: string): ParsedAction | null {
  try {
    const cleaned = raw.replace(/```json\n?|\n?```/g, '').trim();
    const json = JSON.parse(cleaned) as Record<string, unknown>;
    const isDone = json['isDone'] === true;
    const action = normalizeAction(json['action']);
    // Reject an unrecognized action instead of coercing it to a click — unless
    // this is a completion signal, where the action field is irrelevant.
    if (action === null && !isDone) return null;
    return {
      action: action ?? 'assert',
      selector: typeof json['selector'] === 'string' ? json['selector'] : undefined,
      index: typeof json['index'] === 'number' ? json['index'] : undefined,
      value: typeof json['value'] === 'string' ? json['value'] : undefined,
      description: typeof json['description'] === 'string' ? json['description'] : 'Action',
      assertType: typeof json['assertType'] === 'string' ? json['assertType'] as AssertType : undefined,
      assertExpected: typeof json['assertExpected'] === 'string' ? json['assertExpected'] : undefined,
      key: typeof json['key'] === 'string' ? json['key'] : undefined,
      isDone,
    };
  } catch {
    return null;
  }
}

const DOCUMENT_ROOTS = new Set(['body', 'html', ':root', '*']);

/**
 * Why a reply cannot be accepted as a step, whatever the selection mode.
 *
 * `assert visible body` passes on every page, so a plan ending in it "proved"
 * goals that were never reached — the planner then claimed done on a page
 * where nothing had happened. A text assert on body is kept: it checks content.
 * A press_key with no key would be guessed by the driver; ask instead.
 */
export function unusableStepReason(parsed: ParsedAction): string | undefined {
  if (parsed.action === 'assert') {
    const root = DOCUMENT_ROOTS.has((parsed.selector ?? '').trim().toLowerCase());
    const checksContent = (parsed.assertType === 'text' || parsed.assertType === 'url') && !!parsed.assertExpected;
    if (root && !checksContent) {
      return `An assertion on "${parsed.selector?.trim()}" always passes and proves nothing. ` +
        'Assert a specific element or text that only appears if the goal was reached.';
    }
  }
  if (parsed.action === 'press_key' && !parsed.key && !parsed.value) {
    return 'press_key needs a "key" (e.g. "Enter", "ArrowDown", "Escape").';
  }
  return undefined;
}

/** Actions that act on the page as a whole rather than on one element. */
const ELEMENTLESS_ACTIONS = new Set<ActionType>(['navigate', 'wait', 'press_key']);

export type TargetResolution =
  | { ok: true; selector: string | undefined }
  | { ok: false; hint: string };

/**
 * Decide which selector a parsed action will run against.
 *
 * Without an index (`elementIndex` undefined) the model's selector is used as-is,
 * which is the legacy behaviour. With one, a selector may only come from the
 * scanned list — except for an assert on something the list does not contain,
 * such as a success toast, which is not interactive and so is never indexed.
 */
export function resolveTarget(
  parsed: ParsedAction,
  elementIndex: readonly IndexedElement[] | undefined
): TargetResolution {
  if (!elementIndex) return { ok: true, selector: parsed.selector };

  if (parsed.index !== undefined) {
    const selector = resolveElementIndex(elementIndex, parsed.index);
    return selector
      ? { ok: true, selector }
      : { ok: false, hint: `Element [${parsed.index}] does not exist. Choose an index from the list.` };
  }
  if (ELEMENTLESS_ACTIONS.has(parsed.action)) return { ok: true, selector: undefined };
  if (parsed.action === 'assert' && parsed.selector) return { ok: true, selector: parsed.selector };

  return {
    ok: false,
    hint: `"${parsed.action}" needs an element: set "index" to a number from the list instead of writing a selector.`,
  };
}

const ACTION_ALIASES: Record<string, ActionType> = {
  fill: 'type', input: 'type', enter: 'type', write: 'type',
  tap: 'click', press: 'click', goto: 'navigate', visit: 'navigate',
  verify: 'assert', expect: 'assert',
  key: 'press_key', keyboard: 'press_key',
  dropdown: 'select', choose: 'select',
};

const VALID_ACTIONS = new Set<ActionType>([
  'click', 'double_click', 'type', 'navigate', 'wait', 'assert', 'scroll',
  'hover', 'select', 'check', 'uncheck', 'clear', 'press_key', 'drag_drop',
  'upload_file', 'dismiss_dialog',
]);

/** Resolve a raw action to a known ActionType, or `null` if unrecognized. */
function normalizeAction(raw: unknown): ActionType | null {
  if (typeof raw === 'string') {
    const lower = raw.toLowerCase();
    if (VALID_ACTIONS.has(lower as ActionType)) return lower as ActionType;
    if (ACTION_ALIASES[lower]) return ACTION_ALIASES[lower];
  }
  return null;
}

export function buildStep(parsed: ParsedAction, order: number, selector: string | undefined): ExecutionStep {
  const step: ExecutionStep = {
    order,
    action: parsed.action,
    description: parsed.description,
  };
  if (selector) step.selector = selector;
  if (parsed.value) step.value = parsed.value;
  if (parsed.assertType) step.assertType = parsed.assertType;
  if (parsed.assertExpected) step.assertExpected = parsed.assertExpected;
  if (parsed.key) step.key = parsed.key;
  return step;
}
