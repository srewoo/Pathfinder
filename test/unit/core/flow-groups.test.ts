import { describe, it, expect } from 'vitest';
import { flowGroupOf, groupFlows } from '../../../src/core/flow/flow-groups';
import type { Flow } from '../../../src/storage/schemas';

const flow = (name: string, coverageType?: Flow['coverageType']): Flow =>
  ({ flowId: name, name, description: '', steps: [], source: 'hybrid', coverageType, createdAt: '', updatedAt: '' }) as Flow;

describe('flow groups', () => {
  it('given_each_coverage_type_then_it_lands_in_its_group', () => {
    expect(flowGroupOf(flow('a', 'happy'))).toBe('workflows');
    expect(flowGroupOf(flow('a', undefined))).toBe('workflows');
    expect(flowGroupOf(flow('a', 'exploratory'))).toBe('workflows');
    expect(flowGroupOf(flow('a', 'validation'))).toBe('validation');
    expect(flowGroupOf(flow('a', 'boundary'))).toBe('validation');
    expect(flowGroupOf(flow('a', 'empty'))).toBe('validation');
    expect(flowGroupOf(flow('a', 'navigation'))).toBe('navigation');
  });

  it('given_mixed_flows_then_workflows_come_first_and_open_and_order_is_kept', () => {
    const groups = groupFlows([flow('n1', 'navigation'), flow('w1', 'happy'), flow('v1', 'boundary'), flow('w2')]);
    expect(groups.map((g) => g.id)).toEqual(['workflows', 'validation', 'navigation']);
    expect(groups[0].flows.map((f) => f.name)).toEqual(['w1', 'w2']);
    expect(groups.map((g) => g.defaultOpen)).toEqual([true, false, false]);
  });

  it('given_no_flows_of_a_kind_then_that_group_is_omitted', () => {
    expect(groupFlows([flow('w', 'happy')]).map((g) => g.id)).toEqual(['workflows']);
    expect(groupFlows([])).toEqual([]);
  });
});
