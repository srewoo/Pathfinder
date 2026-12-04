/**
 * Retention cap for the media attached to test results.
 *
 * Screenshots (per result, per failed step, visual-diff images) and screencast
 * frames are base64 strings that dominate IndexedDB, and nothing ever removed
 * them: a team running a suite daily would fill the profile's quota, at which
 * point every write — results included — starts failing.
 *
 * The policy keeps the evidence that matters longest: the NEWEST results keep
 * their media; older ones lose it, oldest first, until the total fits under the
 * cap. Only media is removed. Verdicts, steps, errors and healing records are
 * kept, and a pruned result is marked so the UI can say why a screenshot is
 * missing instead of implying it was never captured.
 */
import type { TestResult } from './schemas';
import { testResultDB } from './indexed-db';
import { createLogger } from '../utils/logger';

const log = createLogger('media-retention');

const BYTES_PER_MB = 1024 * 1024;

/** Approximate stored size of a result's media, in bytes (UTF-16 not counted). */
export function mediaBytes(result: TestResult): number {
  let bytes = result.screenshot?.length ?? 0;
  for (const step of result.steps ?? []) bytes += step.screenshot?.length ?? 0;
  for (const frame of result.screencastFrames ?? []) bytes += frame.data.length;
  bytes += result.visualDiff?.diffImage?.length ?? 0;
  return bytes;
}

/** A copy of the result with every media field removed and the pruning recorded. */
export function stripMedia(result: TestResult, now: Date = new Date()): TestResult {
  const { screenshot: _screenshot, screencastFrames: _frames, ...rest } = result;
  return {
    ...rest,
    steps: (result.steps ?? []).map(({ screenshot: _s, ...step }) => step),
    visualDiff: result.visualDiff
      ? { diffPercent: result.visualDiff.diffPercent, matches: result.visualDiff.matches }
      : undefined,
    mediaPrunedAt: now.toISOString(),
  };
}

export interface MediaFootprint {
  id: string;
  startedAt: string;
  bytes: number;
}

/**
 * Which results must lose their media for the rest to fit under `capBytes`.
 *
 * Pure, so the ordering rule — newest kept, oldest pruned — is testable without
 * a database. Results already carrying no media cost nothing and are skipped.
 */
export function planMediaPruning(footprints: readonly MediaFootprint[], capBytes: number): string[] {
  const newestFirst = [...footprints]
    .filter((f) => f.bytes > 0)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const prune: string[] = [];
  let kept = 0;
  for (const footprint of newestFirst) {
    if (kept + footprint.bytes <= capBytes) kept += footprint.bytes;
    else prune.push(footprint.id);
  }
  return prune;
}

export interface RetentionOutcome {
  prunedResults: number;
  freedBytes: number;
}

/**
 * Apply the cap to stored results. Never throws: retention is housekeeping, and
 * failing it must not fail the test run that triggered it.
 */
export async function enforceMediaRetention(capMb: number): Promise<RetentionOutcome> {
  const capBytes = Math.max(0, capMb) * BYTES_PER_MB;
  try {
    const footprints = await testResultDB.project<MediaFootprint>((r) => ({
      id: r.id,
      startedAt: r.startedAt,
      bytes: mediaBytes(r),
    }));
    const prune = new Set(planMediaPruning(footprints, capBytes));
    let freedBytes = 0;
    for (const footprint of footprints) {
      if (!prune.has(footprint.id)) continue;
      const result = await testResultDB.get(footprint.id);
      if (!result) continue;
      await testResultDB.put(stripMedia(result));
      freedBytes += footprint.bytes;
    }
    if (prune.size > 0) {
      log.info(`Media retention pruned ${prune.size} result(s), ~${Math.round(freedBytes / BYTES_PER_MB)} MB`);
    }
    return { prunedResults: prune.size, freedBytes };
  } catch (err) {
    log.warn('Media retention failed; results were left untouched', err);
    return { prunedResults: 0, freedBytes: 0 };
  }
}
