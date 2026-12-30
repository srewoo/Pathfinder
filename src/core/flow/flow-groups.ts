/**
 * Group learnt flows by what they are for.
 *
 * One flat list put a handful of real workflows in among dozens of generated
 * navigation and validation checks. Grouped, the workflows come first and open,
 * and the mechanical checks sit behind a count.
 */
import type { Flow } from '../../storage/schemas';

export type FlowGroupId = 'workflows' | 'validation' | 'navigation';

export interface FlowGroup {
  id: FlowGroupId;
  title: string;
  hint: string;
  /** Whether the group starts expanded. */
  defaultOpen: boolean;
  flows: Flow[];
}

const GROUPS: ReadonlyArray<Omit<FlowGroup, 'flows'>> = [
  { id: 'workflows', title: 'Workflows', hint: 'What a user does: create, edit, search, submit.', defaultOpen: true },
  { id: 'validation', title: 'Validation and limits', hint: 'Empty, invalid and out-of-range input on each form.', defaultOpen: false },
  { id: 'navigation', title: 'Navigation', hint: 'Each page can be reached and loads.', defaultOpen: false },
];

export function flowGroupOf(flow: Pick<Flow, 'coverageType'>): FlowGroupId {
  switch (flow.coverageType) {
    case 'navigation':
      return 'navigation';
    case 'validation':
    case 'boundary':
    case 'empty':
      return 'validation';
    default:
      return 'workflows';
  }
}

/** Groups in display order, each keeping its flows in their stored order. Empty groups are omitted. */
export function groupFlows(flows: readonly Flow[]): FlowGroup[] {
  const buckets = new Map<FlowGroupId, Flow[]>();
  for (const flow of flows) {
    const id = flowGroupOf(flow);
    (buckets.get(id) ?? buckets.set(id, []).get(id)!).push(flow);
  }
  return GROUPS.filter((g) => (buckets.get(g.id)?.length ?? 0) > 0).map((g) => ({ ...g, flows: buckets.get(g.id)! }));
}
