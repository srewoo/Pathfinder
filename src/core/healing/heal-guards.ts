/**
 * What healing is allowed to do.
 *
 * Healing exists for one failure: the locator no longer finds the element the
 * step meant. It was also being applied to failures that are the test's result.
 * A text assertion that fails because the text is wrong is not a locator
 * problem, and "healing" it meant trying other elements until one happened to
 * contain the expected text — a failed check turned into a pass. And a
 * candidate that matches several elements, or any button at all, does not
 * identify the element the step meant.
 */
import type { ExecutionStep } from '../../storage/schemas';

/** The element could not be located (as opposed to: it was found and was wrong). */
const NOT_FOUND_RX =
  /(not found|no element|did not match|could ?n[o']t (find|locate)|unable to (find|locate)|no node|not in (the )?dom|is not attached|matched (0|no) )/i;

/** Assertions that are about absence, or about the network — never about a locator drifting. */
const NEVER_HEALED_ASSERTS = new Set(['not_exists', 'not_visible', 'not_text', 'api_called', 'api_not_called', 'api_status', 'url']);

export type HealDecision = { heal: true } | { heal: false; reason: string };

/** May this failed step be healed at all? */
export function healDecision(step: ExecutionStep, error: string): HealDecision {
  if (!step.selector) return { heal: false, reason: 'the step has no locator to repair' };
  if (step.action !== 'assert') return { heal: true };

  if (NEVER_HEALED_ASSERTS.has(step.assertType ?? '')) {
    return { heal: false, reason: `a "${step.assertType}" assertion does not depend on a locator having moved` };
  }
  if (!NOT_FOUND_RX.test(error)) {
    return {
      heal: false,
      reason: 'the element was found and the assertion failed on its content — that is the result, not a broken locator',
    };
  }
  return { heal: true };
}

const BARE_TAG_RX = /^[a-z][a-z0-9]*$/i;
const ROLE_ONLY_RX = /^([a-z][a-z0-9]*)?\[role=["']?[\w-]+["']?\]$/i;
const POSITION_ONLY_RX = /^([a-z][a-z0-9]*)?:(nth-of-type|nth-child|first-child|last-child|first-of-type|last-of-type)(\(\d+\))?$/i;

/**
 * A selector that names a kind of element, not an element: `button`,
 * `[role="button"]`, `a:nth-of-type(3)`. Whatever it
 * resolves to is a coincidence of the current page.
 */
export function isTooGeneric(selector: string): boolean {
  const s = selector.trim();
  if (!s) return true;
  // Only the last compound matters: `#form button` is scoped, `button` is not.
  if (/[\s>+~]/.test(s)) return false;
  return BARE_TAG_RX.test(s) || ROLE_ONLY_RX.test(s) || POSITION_ONLY_RX.test(s);
}
