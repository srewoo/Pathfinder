import { describe, it, expect } from 'vitest';
import type { FormField, InteractionGraph, PageNode } from '../../../src/storage/schemas';
import { separateAppShell, SHELL_MIN_PAGES } from '../../../src/core/explorer/app-shell';

const field = (selector: string, extra: Partial<FormField> = {}): FormField => ({
  selector,
  type: 'text',
  required: false,
  ...extra,
});

const GLOBAL_SEARCH = field('input[type="text"][placeholder="Search anything"]', { placeholder: 'Search anything', maxLength: 1000 });
const ROOMS_FILTER = field('input[placeholder="Search"]', { placeholder: 'Search' });

function node(url: string, formFields?: FormField[]): PageNode {
  return { url, title: url, formFields } as PageNode;
}

function graph(nodes: PageNode[]): InteractionGraph {
  return { nodes, edges: [], createdAt: '', updatedAt: '' };
}

describe('separateAppShell', () => {
  it('given a field present on every page when separating then it leaves every page and is listed once as global', () => {
    const g = graph([
      node('/home', [GLOBAL_SEARCH]),
      node('/rooms', [GLOBAL_SEARCH, ROOMS_FILTER]),
      node('/templates', [GLOBAL_SEARCH]),
      node('/settings', [GLOBAL_SEARCH, field('#name')]),
    ]);
    const out = separateAppShell(g);
    expect(out.shellFields?.map((f) => f.selector)).toEqual([GLOBAL_SEARCH.selector]);
    expect(out.nodes.find((n) => n.url === '/rooms')?.formFields).toEqual([ROOMS_FILTER]);
    expect(out.nodes.find((n) => n.url === '/home')?.formFields).toBeUndefined();
  });

  it('given a field on only one page when separating then it stays with that page', () => {
    const g = graph([
      node('/a', [GLOBAL_SEARCH]), node('/b', [GLOBAL_SEARCH]), node('/c', [GLOBAL_SEARCH, ROOMS_FILTER]),
    ]);
    expect(separateAppShell(g).nodes.find((n) => n.url === '/c')?.formFields).toEqual([ROOMS_FILTER]);
  });

  it(`given a field shared by fewer than ${SHELL_MIN_PAGES} pages when separating then it is not treated as shell`, () => {
    const g = graph([node('/a', [GLOBAL_SEARCH]), node('/b', [GLOBAL_SEARCH])]);
    const out = separateAppShell(g);
    expect(out.shellFields).toBeUndefined();
    expect(out.nodes[0].formFields).toEqual([GLOBAL_SEARCH]);
  });

  it('given a field on a minority of pages when separating then it stays page-owned even above the page minimum', () => {
    const shared = field('#coupon');
    const pages = Array.from({ length: 10 }, (_, i) => node(`/p${i}`, i < 3 ? [shared, field(`#own${i}`)] : [field(`#own${i}`)]));
    const out = separateAppShell(graph(pages));
    expect(out.shellFields).toBeUndefined();
    expect(out.nodes[0].formFields?.map((f) => f.selector)).toEqual(['#coupon', '#own0']);
  });

  it('given the input graph when separating then it is not mutated', () => {
    const g = graph([node('/a', [GLOBAL_SEARCH]), node('/b', [GLOBAL_SEARCH]), node('/c', [GLOBAL_SEARCH])]);
    const before = JSON.stringify(g);
    separateAppShell(g);
    expect(JSON.stringify(g)).toBe(before);
  });

  it('given an empty or missing graph when separating then it returns it unchanged', () => {
    expect(separateAppShell(undefined)).toBeUndefined();
    expect(separateAppShell(graph([])).nodes).toEqual([]);
  });
});

describe('generation on the shell-separated graph', () => {
  const pages = graph([
    node('/home', [GLOBAL_SEARCH]),
    node('/rooms', [GLOBAL_SEARCH, ROOMS_FILTER]),
    node('/templates', [GLOBAL_SEARCH]),
    node('/insights', [GLOBAL_SEARCH]),
  ]);

  it('given a global search with maxLength when skeletons are enumerated then no page gets a boundary test for it', async () => {
    const { enumerateSkeletons } = await import('../../../src/core/flow/skeleton-enumerator');
    const names = enumerateSkeletons(separateAppShell(pages)).map((d) => d.name);
    expect(names.filter((n) => n.includes('Search anything'))).toEqual([]);
    // Control: the raw graph is what produced "Boundary: Search anything on Rooms".
    expect(enumerateSkeletons(pages).some((d) => d.name.startsWith('Boundary: Search anything'))).toBe(true);
  });

  it('given the shell-separated graph when form fields are listed for generation then the global field appears once, under Global', async () => {
    const { extractAllFormFields } = await import('../../../src/core/explorer/interaction-graph');
    const text = extractAllFormFields(separateAppShell(pages));
    expect(text.split('\n').filter((l) => l.includes('Search anything'))).toHaveLength(1);
    expect(text).toContain('### Global (app shell) fields');
    expect(text).toMatch(/Page: \/rooms\n {2}- Search \[text\]/);
  });
});
