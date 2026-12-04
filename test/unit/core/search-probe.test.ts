import { describe, it, expect, vi } from 'vitest';
import type { FormField } from '../../../src/storage/schemas';
import { isSearchField, probeSearchFields, type SearchProbeDeps, type PageMeasure } from '../../../src/core/explorer/search-probe';

const field = (over: Partial<FormField>): FormField => ({ selector: '#q', type: 'text', required: false, ...over });

describe('isSearchField', () => {
  it.each([
    ['type=search', field({ type: 'search' })],
    ['placeholder "Search"', field({ placeholder: 'Search' })],
    ['placeholder "Search calls, participants, transcripts"', field({ placeholder: 'Search calls, participants, transcripts' })],
    ['label "Filter by name"', field({ label: 'Filter by name' })],
    ['name "q"', field({ name: 'q' })],
  ])('given %s then it is a search field', (_n, f) => {
    expect(isSearchField(f)).toBe(true);
  });

  it.each([
    ['an email field', field({ type: 'email', placeholder: 'Email' })],
    ['a password field', field({ type: 'password', placeholder: 'Search' })],
    ['a plain name field', field({ placeholder: 'Room name' })],
  ])('given %s then it is not a search field', (_n, f) => {
    expect(isSearchField(f)).toBe(false);
  });
});

function deps(measures: PageMeasure[], query = 'Buyer'): SearchProbeDeps & { typed: string[]; cleared: string[]; escaped: number } {
  const calls = { typed: [] as string[], cleared: [] as string[], escaped: 0 };
  let i = 0;
  return {
    ...calls,
    pickQuery: vi.fn(async () => query),
    type: vi.fn(async (sel: string, value: string) => { calls.typed.push(`${sel}=${value}`); }),
    clear: vi.fn(async (sel: string) => { calls.cleared.push(sel); }),
    escape: vi.fn(async () => { calls.escaped++; }),
    measure: vi.fn(async () => measures[Math.min(i++, measures.length - 1)]),
    settle: vi.fn(async () => undefined),
    get typedLog() { return calls.typed; },
  } as never;
}

const m = (rows: number, url = '/rooms', emptyText?: string): PageMeasure => ({ rows, url, emptyText });

describe('probeSearchFields', () => {
  it('given a search that filters the list when probed then it records narrowed with row counts, and clears the field', async () => {
    const d = deps([m(10), m(2), m(10)]);
    const [probe] = await probeSearchFields([field({ placeholder: 'Search' })], new Set(), d);
    expect(probe).toMatchObject({ fieldLabel: 'Search', query: 'Buyer', outcome: 'narrowed', rowsBefore: 10, rowsAfter: 2 });
    expect(d.clear).toHaveBeenCalledWith('#q', expect.any(String));
    expect(d.escape).toHaveBeenCalled();
  });

  it('given a search that shows a no-results message when probed then it records empty-state with the text', async () => {
    const [probe] = await probeSearchFields([field({ placeholder: 'Search' })], new Set(), deps([m(10), m(0, '/rooms', 'No results found')]));
    expect(probe).toMatchObject({ outcome: 'empty-state', emptyText: 'No results found' });
  });

  it('given a search that changes the URL when probed then it records navigated', async () => {
    const [probe] = await probeSearchFields([field({ placeholder: 'Search' })], new Set(), deps([m(10), m(10, '/search?q=x')]));
    expect(probe.outcome).toBe('navigated');
  });

  it('given a field already probed in this run (an app-shell search) when probed again then it is skipped', async () => {
    const seen = new Set<string>(['#q']);
    expect(await probeSearchFields([field({ placeholder: 'Search' })], seen, deps([m(10)]))).toEqual([]);
  });

  it('given no visible text to build a query from when probed then it falls back to a fixed probe word', async () => {
    const d = deps([m(10), m(10)], '');
    const [probe] = await probeSearchFields([field({ placeholder: 'Search' })], new Set(), d);
    expect(probe.query).toBe('test');
  });

  it('given typing fails when probed then nothing is recorded and the run continues', async () => {
    const d = deps([m(10)]);
    (d.type as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('gone'));
    expect(await probeSearchFields([field({ placeholder: 'Search' })], new Set(), d)).toEqual([]);
  });

  it('given non-search fields when probed then they are never typed into', async () => {
    const d = deps([m(10)]);
    await probeSearchFields([field({ placeholder: 'Room name' })], new Set(), d);
    expect(d.type).not.toHaveBeenCalled();
  });
});
