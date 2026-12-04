import { describe, it, expect, vi } from 'vitest';
import { knowledgeForTest, MAX_KNOWLEDGE_CHARS, type KnowledgeSearch } from '../../../src/core/planner/planning-knowledge';
import type { SearchResult } from '../../../src/core/knowledge/vector-search';

const embed = async (texts: string[]) => texts.map(() => [0.1, 0.2]);

const hit = (content: string, score: number): SearchResult => ({
  score,
  record: {
    id: content.slice(0, 8),
    url: 'https://docs.example.com/rooms',
    content,
    embedding: [],
    metadata: { section: 'Rooms' },
  } as unknown as SearchResult['record'],
});

const tc = { title: 'Search rooms', description: 'Filter the rooms table by name' };

describe('knowledgeForTest', () => {
  it('given matching docs when fetching then the passages are formatted with their source', async () => {
    const search: KnowledgeSearch = async () => [hit('Rooms search filters by room name.', 0.8)];
    const text = await knowledgeForTest(tc, embed, search);
    expect(text).toContain('Rooms search filters by room name.');
    expect(text).toContain('https://docs.example.com/rooms');
  });

  it('given the test title and description when fetching then both form the query', async () => {
    const search = vi.fn<Parameters<KnowledgeSearch>, ReturnType<KnowledgeSearch>>(async () => []);
    await knowledgeForTest(tc, embed, search);
    expect(search).toHaveBeenCalledWith('Search rooms Filter the rooms table by name', embed, 3);
  });

  it('given only low-score matches when fetching then no context is returned', async () => {
    const search: KnowledgeSearch = async () => [hit('Unrelated billing text', 0.1)];
    expect(await knowledgeForTest(tc, embed, search)).toBeUndefined();
  });

  it('given nothing indexed when fetching then no context is returned', async () => {
    expect(await knowledgeForTest(tc, embed, async () => [])).toBeUndefined();
  });

  it('given the search throws when fetching then planning continues without docs', async () => {
    const search: KnowledgeSearch = async () => { throw new Error('no embedder'); };
    expect(await knowledgeForTest(tc, embed, search)).toBeUndefined();
  });

  it('given very long docs when fetching then the context is capped', async () => {
    const search: KnowledgeSearch = async () => [hit('x'.repeat(10_000), 0.9)];
    const text = await knowledgeForTest(tc, embed, search);
    expect(text!.length).toBeLessThanOrEqual(MAX_KNOWLEDGE_CHARS + 20);
    expect(text).toMatch(/truncated\]$/);
  });

  it('given an empty title and description when fetching then no search runs', async () => {
    const search = vi.fn<Parameters<KnowledgeSearch>, ReturnType<KnowledgeSearch>>(async () => []);
    expect(await knowledgeForTest({ title: '', description: '' }, embed, search)).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});
