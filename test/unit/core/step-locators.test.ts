import { describe, it, expect } from 'vitest';
import type { InteractionGraph, PageNode } from '../../../src/storage/schemas';
import {
  knownSelectors,
  locatorsFromText,
  renderStepsWithLocators,
} from '../../../src/core/test-gen/step-locators';
import { buildConstraintPreplan, type ConstraintTestSpec } from '../../../src/core/test-gen/constraint-test-generator';
import { projectFlowToTestCases } from '../../../src/core/test-gen/flow-projection';

const graph = {
  nodes: [
    {
      url: '/rooms',
      title: 'Rooms',
      formFields: [{ selector: 'input[placeholder="Search"]', type: 'text', required: false }],
      formOutcomes: [{ result: 'error', submitSelector: 'button.submit', errorSelectors: ['.err'], filledFields: [] }],
    } as unknown as PageNode,
  ],
  edges: [{ from: '/a', to: '/rooms', selector: 'a[href="/rooms"]', action: 'click', label: 'Rooms' }],
  shellFields: [{ selector: 'input[type="text"][placeholder="Search anything"]', type: 'text', required: false }],
  createdAt: '',
  updatedAt: '',
} as unknown as InteractionGraph;

describe('knownSelectors', () => {
  it('given a graph when collecting then it includes page fields, shell fields, edges, submit and error selectors', () => {
    const known = knownSelectors(graph);
    for (const s of ['input[placeholder="Search"]', 'input[type="text"][placeholder="Search anything"]', 'a[href="/rooms"]', 'button.submit', '.err']) {
      expect(known.has(s), s).toBe(true);
    }
  });
});

describe('locatorsFromText', () => {
  const known = knownSelectors(graph);

  it('given a step that quotes a captured selector when extracting then that selector is the step locator', () => {
    expect(locatorsFromText(['Type "x" into the input[placeholder="Search"] field', 'Verify rooms update'], known))
      .toEqual(['input[placeholder="Search"]', null]);
  });

  it('given a selector the model invented when extracting then it is not saved as a locator', () => {
    expect(locatorsFromText(['Click #made-up-button'], known)).toEqual([null]);
  });

  it('given a CSS-escaped copy of a captured selector when extracting then it still matches', () => {
    expect(locatorsFromText(['Enter "a" in (input[type="text"][placeholder="Search\\ anything"])'], known))
      .toEqual(['input[type="text"][placeholder="Search anything"]']);
  });

  it('given two captured selectors where one contains the other when extracting then the longer, more specific one wins', () => {
    const k = new Set(['button', 'button.submit']);
    expect(locatorsFromText(['Click the button.submit control'], k)).toEqual(['button.submit']);
  });
});

describe('renderStepsWithLocators', () => {
  it('given steps and aligned locators when rendering then each located step carries its locator', () => {
    expect(renderStepsWithLocators(['Type x', 'Verify'], ['#q', null])).toEqual(['Type x  [locator: #q]', 'Verify']);
  });

  it('given no locators when rendering then steps are unchanged', () => {
    expect(renderStepsWithLocators(['a'], undefined)).toEqual(['a']);
  });
});

describe('buildConstraintPreplan', () => {
  const base: ConstraintTestSpec = {
    title: 't', description: 'd', type: 'edge', fieldSelector: '#name', fieldLabel: 'Name',
    testValue: 'x'.repeat(5), expectError: true, errorHint: 'too long',
    submitSelector: 'button.submit', observedErrorSelector: '.err', observedErrorMessage: 'Too long',
  };

  it('given a fully grounded spec when building then every step is executable with real selectors', () => {
    expect(buildConstraintPreplan(base)).toEqual([
      { order: 1, action: 'type', selector: '#name', value: 'xxxxx', description: 'Enter "xxxxx" in the "Name" field' },
      { order: 2, action: 'click', selector: 'button.submit', description: 'Submit the form' },
      { order: 3, action: 'assert', selector: '.err', assertType: 'text', assertExpected: 'Too long', description: 'Verify the error "Too long" is shown' },
    ]);
  });

  it('given an empty test value when building then the field is cleared instead of typed', () => {
    expect(buildConstraintPreplan({ ...base, testValue: '' })?.[0]).toMatchObject({ action: 'clear', selector: '#name' });
  });

  it('given no observed submit control or no observed oracle when building then there is no preplan (the LLM must resolve it)', () => {
    expect(buildConstraintPreplan({ ...base, submitSelector: undefined })).toBeUndefined();
    expect(buildConstraintPreplan({ ...base, observedErrorSelector: undefined })).toBeUndefined();
    expect(buildConstraintPreplan({ ...base, customVerify: 'payload not reflected' })).toBeUndefined();
  });
});

describe('projectFlowToTestCases', () => {
  it('given a flow with one selector-less step when projecting then stepLocators still keep the captured ones', () => {
    const [tc] = projectFlowToTestCases({
      flowId: 'f', name: 'n', description: '', startUrl: '/rooms', signature: 's', coverageType: 'happy_path',
      steps: [
        { order: 1, action: 'type', target: 'Search', selector: 'input[placeholder="Search"]', value: 'Q3', description: 'Search' },
        { order: 2, action: 'click', target: 'Some button', description: 'Click it' },
      ],
    } as never);
    expect(tc.preplan).toBeUndefined();
    expect(tc.stepLocators).toEqual(['input[placeholder="Search"]', null]);
  });
});
