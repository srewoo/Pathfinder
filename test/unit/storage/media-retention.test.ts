import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { testResultDB, clearAllData } from '../../../src/storage/indexed-db';
import {
  enforceMediaRetention,
  mediaBytes,
  planMediaPruning,
  stripMedia,
} from '../../../src/storage/media-retention';
import type { TestResult } from '../../../src/storage/schemas';

const MB = 1024 * 1024;

function result(id: string, startedAt: string, mediaChars: number): TestResult {
  return {
    id,
    testCaseId: `tc-${id}`,
    testCaseTitle: id,
    status: 'failed',
    startedAt,
    runId: 'run-1',
    healingAttempts: [],
    errorMessage: 'boom',
    screenshot: 'a'.repeat(mediaChars),
    steps: [
      {
        step: { order: 0, action: 'click', selector: '#x', description: 'click x' },
        status: 'failed',
        duration: 5,
        screenshot: 'b'.repeat(10),
      },
    ],
    screencastFrames: [{ data: 'c'.repeat(20), timestamp: 1, sessionId: 1 }],
  } as unknown as TestResult;
}

describe('media retention — pure parts', () => {
  it('given_a_result_then_media_bytes_sum_every_media_field', () => {
    expect(mediaBytes(result('r', '2026-01-01', 100))).toBe(130);
  });

  it('given_a_stripped_result_then_media_is_gone_and_evidence_is_kept', () => {
    const stripped = stripMedia(result('r', '2026-01-01', 100), new Date('2026-12-04T00:00:00Z'));
    expect(mediaBytes(stripped)).toBe(0);
    expect(stripped.errorMessage).toBe('boom');
    expect(stripped.steps).toHaveLength(1);
    expect(stripped.status).toBe('failed');
    expect(stripped.mediaPrunedAt).toBe('2026-12-04T00:00:00.000Z');
  });

  it('given_results_over_the_cap_then_the_oldest_are_pruned_first', () => {
    const plan = planMediaPruning(
      [
        { id: 'old', startedAt: '2026-01-01', bytes: 40 },
        { id: 'mid', startedAt: '2026-02-01', bytes: 40 },
        { id: 'new', startedAt: '2026-03-01', bytes: 40 },
      ],
      100
    );
    expect(plan).toEqual(['old']);
  });

  it('given_everything_fits_then_nothing_is_pruned', () => {
    expect(planMediaPruning([{ id: 'a', startedAt: '2026-01-01', bytes: 10 }], 10)).toEqual([]);
  });

  it('given_a_zero_cap_then_every_result_with_media_is_pruned_and_mediafree_ones_are_ignored', () => {
    const plan = planMediaPruning(
      [
        { id: 'a', startedAt: '2026-01-01', bytes: 1 },
        { id: 'b', startedAt: '2026-01-02', bytes: 0 },
      ],
      0
    );
    expect(plan).toEqual(['a']);
  });
});

describe('enforceMediaRetention against IndexedDB', () => {
  beforeEach(async () => {
    await clearAllData();
  });

  it('given_stored_results_over_the_cap_then_only_the_oldest_lose_media', async () => {
    await testResultDB.put(result('old', '2026-01-01T00:00:00Z', MB));
    await testResultDB.put(result('new', '2026-02-01T00:00:00Z', MB));

    const outcome = await enforceMediaRetention(1.5);

    expect(outcome.prunedResults).toBe(1);
    expect((await testResultDB.get('old'))?.screenshot).toBeUndefined();
    expect((await testResultDB.get('old'))?.mediaPrunedAt).toBeDefined();
    expect((await testResultDB.get('new'))?.screenshot).toHaveLength(MB);
  });

  it('given_results_under_the_cap_then_nothing_changes', async () => {
    await testResultDB.put(result('only', '2026-01-01T00:00:00Z', 100));
    const outcome = await enforceMediaRetention(200);
    expect(outcome).toEqual({ prunedResults: 0, freedBytes: 0 });
    expect((await testResultDB.get('only'))?.mediaPrunedAt).toBeUndefined();
  });
});
