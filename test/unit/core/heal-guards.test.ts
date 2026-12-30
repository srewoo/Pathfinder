import { describe, it, expect, vi, beforeEach } from 'vitest';
import { healDecision, isTooGeneric } from '../../../src/core/healing/heal-guards';
import type { ExecutionStep } from '../../../src/storage/schemas';

vi.mock('../../../src/core/healing/dom-similarity', () => ({ findSimilarElements: vi.fn() }));
vi.mock('../../../src/core/healing/selector-generator', () => ({
  generateAlternativeSelectors: vi.fn().mockResolvedValue([]),
  getDOMContext: vi.fn().mockResolvedValue(''),
}));
vi.mock('../../../src/core/healing/attribute-selector', () => ({ buildAttributeSelectors: vi.fn().mockResolvedValue([]) }));
vi.mock('../../../src/core/healing/visual-locator', () => ({ proposeSelectorFromScreenshot: vi.fn().mockResolvedValue([]) }));
vi.mock('../../../src/core/executor/action-runner', () => ({ runStep: vi.fn() }));

import { healStep } from '../../../src/core/healing/self-healer';
import { findSimilarElements } from '../../../src/core/healing/dom-similarity';

const click: ExecutionStep = { order: 1, action: 'click', selector: '#submit-order', description: 'Place the order' };
const textAssert: ExecutionStep = { order: 2, action: 'assert', assertType: 'text', assertExpected: 'Saved', selector: '#msg', description: 'Saved shows' };

describe('healDecision', () => {
  it('given_an_action_step_then_it_may_be_healed', () => {
    expect(healDecision(click, 'No element matched locator').heal).toBe(true);
  });
  it('given_an_assertion_whose_element_was_not_found_then_it_may_be_healed', () => {
    expect(healDecision(textAssert, 'Element not found: #msg').heal).toBe(true);
  });
  it('given_an_assertion_that_failed_on_content_then_it_is_never_healed', () => {
    const d = healDecision(textAssert, 'Text mismatch: expected to contain "Saved", got "Error 500"');
    expect(d.heal).toBe(false);
  });
  it('given_absence_network_or_url_assertions_then_they_are_never_healed', () => {
    for (const assertType of ['not_exists', 'not_visible', 'not_text', 'api_status', 'api_called', 'url'] as const) {
      expect(healDecision({ ...textAssert, assertType }, 'Element not found').heal, assertType).toBe(false);
    }
  });
  it('given_a_step_with_no_selector_then_there_is_nothing_to_heal', () => {
    expect(healDecision({ ...click, selector: undefined }, 'not found').heal).toBe(false);
  });
});

describe('isTooGeneric', () => {
  it('given_a_bare_tag_role_or_position_then_it_is_too_generic', () => {
    for (const s of ['button', 'a', '[role="button"]', 'div[role=dialog]', 'a:nth-of-type(3)', ':first-child', '']) {
      expect(isTooGeneric(s), s).toBe(true);
    }
  });
  it('given_an_id_testid_named_attribute_or_scoped_selector_then_it_is_specific_enough', () => {
    for (const s of ['#place-order', '[data-testid="submit"]', 'button[name="save"]', 'button.primary', '#form button', '[type="submit"]']) {
      expect(isTooGeneric(s), s).toBe(false);
    }
  });
});

describe('healStep guards', () => {
  const ai = { chat: vi.fn(), embed: vi.fn() } as never;
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('given_a_content_mismatch_then_no_candidate_is_even_tried', async () => {
    const runner = vi.fn();
    const result = await healStep(textAssert, 'Text mismatch: expected to contain "Saved", got "Failed"', 1, ai, runner);
    expect(result.success).toBe(false);
    expect(runner).not.toHaveBeenCalled();
    expect(findSimilarElements).not.toHaveBeenCalled();
  });

  it('given_a_candidate_matching_several_elements_then_it_is_rejected', async () => {
    vi.mocked(findSimilarElements).mockResolvedValue(['button.primary']);
    const runner = vi.fn(async (step: ExecutionStep) => ({
      step,
      duration: 1,
      // Visible, but not unique.
      status: step.assertType === 'exact_count' ? ('failed' as const) : ('passed' as const),
    }));
    const result = await healStep(click, 'No element matched locator', 1, ai, runner);
    expect(result.success).toBe(false);
  });

  it('given_a_generic_candidate_then_it_is_rejected_without_probing', async () => {
    vi.mocked(findSimilarElements).mockResolvedValue(['[role="button"]']);
    const runner = vi.fn(async (step: ExecutionStep) => ({ step, duration: 1, status: 'passed' as const }));
    const result = await healStep(click, 'No element matched locator', 1, ai, runner);
    expect(result.success).toBe(false);
    expect(runner).not.toHaveBeenCalled();
  });

  it('given_a_unique_specific_visible_candidate_then_the_step_is_healed', async () => {
    vi.mocked(findSimilarElements).mockResolvedValue(['#place-order']);
    const runner = vi.fn(async (step: ExecutionStep) => ({ step, duration: 1, status: 'passed' as const }));
    const result = await healStep(click, 'No element matched locator', 1, ai, runner);
    expect(result.success).toBe(true);
    expect(result.healedStep?.selector).toBe('#place-order');
  });
});
