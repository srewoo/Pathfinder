import { describe, it, expect } from 'vitest';
import type { PageNode } from '../../../src/storage/schemas';
import { describePageObservations } from '../../../src/core/explorer/page-observations';
import { serializeGraphForAI, serializeGraphForFlowLearning } from '../../../src/core/explorer/interaction-graph';

const node = {
  url: '/rooms',
  title: 'Rooms',
  formFields: [{ selector: '#q', type: 'text', required: false, placeholder: 'Search' }],
  searchProbes: [
    { fieldSelector: '#q', fieldLabel: 'Search', query: 'Buyer', outcome: 'narrowed', rowsBefore: 10, rowsAfter: 2 },
    { fieldSelector: '#g', fieldLabel: 'Search anything', query: 'zzz', outcome: 'empty-state', rowsBefore: 10, rowsAfter: 0, emptyText: 'No results found' },
  ],
  writeControls: [{ selector: 'button[aria-label="clone"]', label: 'clone', requests: ['POST https://api.x/core/graphql (cloneRoom)'], outcome: 'refused' }],
} as unknown as PageNode;

describe('describePageObservations', () => {
  it('given search probes and write controls when described then each is one readable line', () => {
    expect(describePageObservations(node)).toEqual([
      '  Search behaviour (observed):',
      '    · "Search" [#q] with "Buyer" → narrowed the list (10 → 2 rows)',
      '    · "Search anything" [#g] with "zzz" → showed "No results found"',
      '  Controls that WRITE (blocked in read-only exploration; treat as mutations):',
      '    · "clone" [button[aria-label="clone"]] → POST https://api.x/core/graphql (cloneRoom)',
    ]);
  });

  it('given a page with neither when described then nothing is added', () => {
    expect(describePageObservations({ url: '/a', title: 'A' } as PageNode)).toEqual([]);
  });

  it('given the graph serializers when a page has observations then both include them', () => {
    const graph = { nodes: [node], edges: [], createdAt: '', updatedAt: '' };
    expect(serializeGraphForAI(graph)).toContain('Controls that WRITE');
    expect(serializeGraphForFlowLearning(graph)).toContain('Search behaviour (observed)');
  });
});
