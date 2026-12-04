import { describe, it, expect } from 'vitest';
import {
  buildPromotedPreplan,
  isPreplanCurrent,
  promotionUpdate,
  stepsSignature,
} from '../../../src/core/executor/plan-promotion';
import type { ExecutionStep, StepResult, TestCase } from '../../../src/storage/schemas';

const plan: ExecutionStep[] = [
  { order: 1, action: 'navigate', value: 'https://app.example.com/rooms', description: 'Open rooms' },
  { order: 2, action: 'type', selector: 'input.rooms-search', value: 'Acme', description: 'Search rooms' },
  { order: 3, action: 'assert', selector: 'tbody tr', assertType: 'visible', description: 'Rows shown' },
];

const ran = (step: ExecutionStep, status: StepResult['status'] = 'passed', extra: Partial<StepResult> = {}): StepResult => ({
  step,
  status,
  duration: 1,
  ...extra,
});

const testCase = (over: Partial<TestCase> = {}): TestCase => ({
  id: 't1',
  title: 'Search rooms',
  description: 'Filter the rooms table',
  type: 'positive',
  source: 'generated',
  steps: ['Open rooms', 'Type Acme into the rooms search', 'Rows are shown'],
  stepLocators: [null, 'input.rooms-search', null],
  status: 'pending',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...over,
} as TestCase);

describe('buildPromotedPreplan', () => {
  it('given every planned step passed when promoting then the plan is returned as planned', () => {
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: plan.map((s) => ran(s)) })).toEqual(plan);
  });

  it('given a healed step when promoting then the healed selector replaces the planned one', () => {
    const results = plan.map((s) => ran(s));
    results[1] = ran(plan[1], 'passed', {
      healingAttempt: { method: 'similarity', originalSelector: 'input.rooms-search', healedSelector: 'input#rooms-q', success: true } as StepResult['healingAttempt'],
    });
    const promoted = buildPromotedPreplan({ planSteps: plan, stepResults: results });
    expect(promoted?.[1].selector).toBe('input#rooms-q');
    expect(plan[1].selector).toBe('input.rooms-search'); // input not mutated
  });

  it('given a failed or skipped step when promoting then nothing is promoted', () => {
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: [ran(plan[0]), ran(plan[1], 'failed'), ran(plan[2])] })).toBeNull();
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: [ran(plan[0]), ran(plan[1], 'skipped'), ran(plan[2])] })).toBeNull();
  });

  it('given a planned step that never ran when promoting then nothing is promoted', () => {
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: [ran(plan[0]), ran(plan[1])] })).toBeNull();
  });

  it('given a run-added auto-assertion at a fractional order when promoting then it is left out', () => {
    const auto: ExecutionStep = { order: 2.5, action: 'assert', selector: '.toast', assertType: 'visible', description: 'auto' };
    const results = [ran(plan[0]), ran(plan[1]), ran(auto), ran(plan[2])];
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: results })).toHaveLength(3);
  });

  it('given a data-driven run when promoting then nothing is promoted', () => {
    expect(buildPromotedPreplan({ planSteps: plan, stepResults: plan.map((s) => ran(s)), dataRowIndex: 0 })).toBeNull();
  });

  it('given a plan that repeats a step order when promoting then nothing is promoted', () => {
    const dup = [plan[0], { ...plan[1], order: 1 }];
    expect(buildPromotedPreplan({ planSteps: dup, stepResults: dup.map((s) => ran(s)) })).toBeNull();
  });

  it('given an empty plan when promoting then nothing is promoted', () => {
    expect(buildPromotedPreplan({ planSteps: [], stepResults: [] })).toBeNull();
  });
});

describe('promotionUpdate', () => {
  it('given a test without a preplan when promoting then the plan is saved with its source and signature', () => {
    const tc = testCase();
    const update = promotionUpdate(tc, plan, new Date('2026-12-04T10:00:00.000Z'));
    expect(update).toEqual({
      preplan: plan,
      preplanSource: 'run',
      preplanStepsSignature: stepsSignature(tc),
      preplanPromotedAt: '2026-12-04T10:00:00.000Z',
    });
  });

  it('given the run replayed the saved preplan unchanged when promoting then no update is written', () => {
    expect(promotionUpdate(testCase({ preplan: plan }), plan)).toBeNull();
  });

  it('given no promotable plan when updating then no update is written', () => {
    expect(promotionUpdate(testCase(), null)).toBeNull();
  });
});

describe('isPreplanCurrent', () => {
  it('given an exploration preplan without a signature then it is current', () => {
    expect(isPreplanCurrent(testCase({ preplan: plan }))).toBe(true);
  });

  it('given a run-promoted preplan and unchanged steps then it is current', () => {
    const tc = testCase();
    expect(isPreplanCurrent({ ...tc, preplan: plan, preplanStepsSignature: stepsSignature(tc) })).toBe(true);
  });

  it('given a run-promoted preplan and edited steps then it is stale', () => {
    const tc = testCase();
    const sig = stepsSignature(tc);
    expect(isPreplanCurrent({ ...tc, steps: ['Something else'], preplan: plan, preplanStepsSignature: sig })).toBe(false);
  });

  it('given a run-promoted preplan and a changed locator then it is stale', () => {
    const tc = testCase();
    const sig = stepsSignature(tc);
    expect(isPreplanCurrent({ ...tc, stepLocators: [null, 'input#other', null], preplan: plan, preplanStepsSignature: sig })).toBe(false);
  });

  it('given no preplan then it is not current', () => {
    expect(isPreplanCurrent(testCase())).toBe(false);
  });
});
