/**
 * Product documentation for step-by-step (interactive) planning.
 *
 * The Knowledge base fed flow learning, test generation and the one-shot
 * planner, but not the interactive planner, which is the path a run tries
 * first. It chose elements and expected outcomes from the page alone, so a
 * feature whose behaviour is only documented (what a filter does, which value
 * a field expects) was guessed at.
 *
 * The context is fetched once per plan and sent with every step request, so it
 * is kept small: a few top passages, hard-capped in size.
 */
import type { TestCase } from '../../storage/schemas';
import { searchByText, formatSearchResults, type SearchResult } from '../knowledge/vector-search';
import { createLogger } from '../../utils/logger';

const log = createLogger('planning-knowledge');

/** Passages per plan. */
const TOP_K = 3;
/** Below this the match is noise, not documentation about the feature. */
const MIN_SCORE = 0.3;
/** ~750 tokens, repeated on every step request of a plan. */
export const MAX_KNOWLEDGE_CHARS = 3_000;

export type KnowledgeSearch = (
  query: string,
  embed: (texts: string[]) => Promise<number[][]>,
  topK: number
) => Promise<SearchResult[]>;

/**
 * Documentation relevant to this test, or undefined when none is indexed, none
 * matches, or the lookup fails — planning proceeds without it either way.
 */
export async function knowledgeForTest(
  testCase: Pick<TestCase, 'title' | 'description'>,
  embed: (texts: string[]) => Promise<number[][]>,
  search: KnowledgeSearch = searchByText
): Promise<string | undefined> {
  const query = [testCase.title, testCase.description].filter(Boolean).join(' ').trim();
  if (!query) return undefined;
  try {
    const results = (await search(query, embed, TOP_K)).filter((r) => r.score >= MIN_SCORE);
    if (results.length === 0) return undefined;
    const text = formatSearchResults(results);
    return text.length > MAX_KNOWLEDGE_CHARS ? `${text.slice(0, MAX_KNOWLEDGE_CHARS)}\n[…truncated]` : text;
  } catch (err) {
    log.warn('Knowledge lookup for interactive planning failed — planning without docs', err);
    return undefined;
  }
}
