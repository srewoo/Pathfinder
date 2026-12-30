import { describe, it, expect } from 'vitest';
import { buildPromotedPreplan } from '../../../src/core/executor/plan-promotion';
import type { ExecutionStep, StepResult } from '../../../src/storage/schemas';

const plan: ExecutionStep[] = [
  { order: 1, action: 'type', selector: '#name', value: 'Apollo', description: 'Enter the name' },
  { order: 2, action: 'click', selector: '#create', description: 'Click Create project' },
  { order: 3, action: 'click', selector: '#close', description: 'Close the panel' },
];
const passed = (step: ExecutionStep): StepResult => ({ step, status: 'passed', duration: 1 });
const observed: ExecutionStep = { order: 2.01, action: 'assert', selector: 'body', assertType: 'text', assertExpected: 'Project created', description: 'The page reports "Project created" [observed]' };

describe('buildPromotedPreplan with observed assertions', () => {
  it('given_an_assertion_observed_after_a_submit_then_it_is_saved_in_position', () => {
    const promoted = buildPromotedPreplan({ planSteps: plan, stepResults: plan.map(passed), observedAssertions: [observed] });
    expect(promoted?.map((s) => s.order)).toEqual([1, 2, 2.01, 3]);
    expect(promoted?.[2]).toMatchObject({ action: 'assert', assertExpected: 'Project created' });
  });
  it('given_no_observed_assertions_then_the_plan_is_saved_as_it_ran', () => {
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: plan.map(passed) })?.map((s) => s.order)).toEqual([1, 2, 3]);
  });
  it('given_a_planned_step_that_failed_then_nothing_is_saved_even_with_observed_assertions', () => {
    const results = [passed(plan[0]), { step: plan[1], status: 'failed' as const, duration: 1 }];
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: results, observedAssertions: [observed] })).toBeNull();
  });
  it('given_an_observed_assertion_at_an_order_already_used_then_it_is_not_duplicated', () => {
    const clash = { ...observed, order: 3 };
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: plan.map(passed), observedAssertions: [clash] })).toHaveLength(3);
  });
  it('given_the_saved_plan_then_the_input_steps_are_not_mutated', () => {
    const promoted = buildPromotedPreplan({ planSteps: plan, stepResults: plan.map(passed), observedAssertions: [observed] });
    promoted![2].assertExpected = 'changed';
    expect(observed.assertExpected).toBe('Project created');
  });
});
