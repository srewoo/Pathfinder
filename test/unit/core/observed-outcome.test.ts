import { describe, it, expect } from 'vitest';
import { dropPresenceOnlyAssertions, observedOutcomeAssertions } from '../../../src/core/planner/observed-outcome';
import { uncheckedOutcomeFinding } from '../../../src/core/executor/run-integrity';
import { diffState, type StateSnapshot } from '../../../src/core/analysis/state-diff';
import type { ExecutionStep } from '../../../src/storage/schemas';
import type { NetworkResponse } from '../../../src/core/driver';

const snap = (over: { url?: string; text?: string; live?: string[]; networkCount?: number } = {}): StateSnapshot => ({
  url: over.url ?? 'https://app.test/projects',
  title: 'Projects',
  dom: { text: over.text ?? 'Projects Website relaunch', textContentLength: (over.text ?? '').length, elementCount: 10, tagCounts: {}, fieldValues: {}, liveRegions: over.live ?? [] },
  storage: { local: {}, session: {} },
  networkCount: over.networkCount ?? 0,
});
const click: ExecutionStep = { order: 3, action: 'click', selector: '#create-project', description: 'Click Create project' };
const typed: ExecutionStep[] = [
  { order: 1, action: 'type', selector: '#project-name', value: 'Apollo launch', description: 'Enter the project name' },
  { order: 2, action: 'type', selector: '#pw', value: 'S3cret!pass', description: 'Enter the password' },
];
const response = (method: string, url: string, status: number) => ({ method, url, status }) as NetworkResponse;

function outcome(before: StateSnapshot, after: StateSnapshot, log: NetworkResponse[] = [], step = click) {
  return observedOutcomeAssertions({ step, before, after, diff: diffState(before, after, log), priorSteps: typed });
}

describe('observedOutcomeAssertions', () => {
  it('given_a_new_message_a_new_row_and_a_successful_write_then_all_three_are_asserted', () => {
    const before = snap();
    const after = snap({ text: 'Projects Website relaunch Apollo launch Project created', live: ['Project created'], networkCount: 1 });
    const steps = outcome(before, after, [response('POST', 'https://app.test/api/projects?x=1', 201)]);
    expect(steps.map((s) => `${s.assertType}:${s.assertExpected}`)).toEqual([
      'api_status:POST /api/projects 2xx',
      'text:Project created',
      'text:Apollo launch',
    ]);
    expect(steps.every((s) => s.action === 'assert')).toBe(true);
  });

  it('given_a_typed_password_that_appears_on_the_page_then_it_is_never_asserted', () => {
    const steps = outcome(snap(), snap({ text: 'Projects S3cret!pass' }));
    expect(JSON.stringify(steps)).not.toContain('S3cret');
  });

  it('given_a_value_already_on_the_page_before_the_click_then_it_is_not_an_outcome', () => {
    const steps = outcome(snap({ text: 'Apollo launch' }), snap({ text: 'Apollo launch saved' }));
    expect(steps.filter((s) => s.assertExpected === 'Apollo launch')).toHaveLength(0);
  });

  it('given_a_failed_write_then_nothing_is_recorded_as_the_expected_outcome', () => {
    // The page says "Saved" over a 500: that message must not become the expectation.
    const steps = outcome(snap(), snap({ live: ['Saved'], networkCount: 1 }), [response('PUT', 'https://app.test/api/settings', 500)]);
    expect(steps).toEqual([]);
  });

  it('given_navigation_then_the_new_path_is_asserted', () => {
    const steps = outcome(snap(), snap({ url: 'https://app.test/projects/42?tab=1' }));
    expect(steps).toContainEqual(expect.objectContaining({ assertType: 'url', assertExpected: '/projects/42' }));
  });

  it('given_nothing_changed_or_a_non_action_step_then_nothing_is_asserted', () => {
    expect(outcome(snap(), snap())).toEqual([]);
    const type: ExecutionStep = { order: 1, action: 'type', selector: '#a', value: 'abc', description: 'type' };
    expect(outcome(snap(), snap({ live: ['x'] }), [], type)).toEqual([]);
  });
});

describe('dropPresenceOnlyAssertions', () => {
  it('given_an_assert_that_the_clicked_button_is_visible_then_it_is_removed_and_orders_are_renumbered', () => {
    const steps: ExecutionStep[] = [
      { order: 1, action: 'assert', selector: '#tab', assertType: 'visible', description: 'tab present' },
      { order: 2, action: 'click', selector: '#save', description: 'save' },
      { order: 3, action: 'assert', selector: '#save', assertType: 'visible', description: 'saved' },
      { order: 4, action: 'assert', selector: 'body', assertType: 'text', assertExpected: 'Saved', description: 'msg' },
    ];
    const out = dropPresenceOnlyAssertions(steps);
    expect(out.map((s) => s.selector)).toEqual(['#tab', '#save', 'body']);
    expect(out.map((s) => s.order)).toEqual([1, 2, 3]);
  });
  it('given_a_text_assertion_on_an_element_that_was_used_then_it_is_kept', () => {
    const steps: ExecutionStep[] = [
      { order: 1, action: 'click', selector: '#btn', description: 'click' },
      { order: 2, action: 'assert', selector: '#btn', assertType: 'text', assertExpected: 'Following', description: 'label flips' },
    ];
    expect(dropPresenceOnlyAssertions(steps)).toHaveLength(2);
  });
});

describe('uncheckedOutcomeFinding', () => {
  const save: ExecutionStep = { order: 2, action: 'click', selector: '#save', description: 'Save the profile' };
  it('given_a_submit_with_no_assertion_after_it_then_a_high_finding', () => {
    expect(uncheckedOutcomeFinding([save])?.severity).toBe('high');
  });
  it('given_an_assertion_after_the_submit_then_none', () => {
    expect(uncheckedOutcomeFinding([save, { order: 3, action: 'assert', assertType: 'text', description: 'ok' }])).toBeUndefined();
  });
  it('given_no_submit_step_or_no_steps_then_none', () => {
    expect(uncheckedOutcomeFinding([{ order: 1, action: 'click', selector: '#tasks', description: 'Open the Tasks page' }])).toBeUndefined();
    expect(uncheckedOutcomeFinding([])).toBeUndefined();
    expect(uncheckedOutcomeFinding(undefined)).toBeUndefined();
  });
});
