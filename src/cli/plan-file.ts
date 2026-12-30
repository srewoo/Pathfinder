/**
 * Read a plans file exported from the extension and decide what can run.
 *
 * The file is external input, so it is validated before use. Only the fields
 * the runner reads are checked; the rest of each test case passes through.
 */
import { z } from 'zod';
import type { ExecutionStep } from '../storage/schemas';

const StepSchema = z.looseObject({
  order: z.number(),
  action: z.string().min(1),
  description: z.string().default(''),
});

const TestCaseSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string().min(1),
  startUrl: z.string().optional(),
  preplan: z.array(StepSchema).optional(),
  quarantined: z.boolean().optional(),
});

const PlansFileSchema = z.object({
  version: z.string(),
  exportedAt: z.string().optional(),
  testCases: z.array(TestCaseSchema),
  plans: z.record(z.string(), z.array(StepSchema)).default({}),
});

export interface RunnableTest {
  id: string;
  title: string;
  startUrl?: string;
  steps: ExecutionStep[];
}

export interface SkippedTest {
  id: string;
  title: string;
  reason: string;
}

export interface Selection {
  runnable: RunnableTest[];
  skipped: SkippedTest[];
}

export type LoadResult = { ok: true; selection: Selection } | { ok: false; error: string };

export const NO_PLAN_REASON = 'no saved plan — run it once in the extension so a passing plan is recorded, then export again';

/** Rewrite `url` onto `baseUrl`'s origin when it shares the recorded origin. */
export function rebase(url: string, recordedOrigin: string | undefined, baseUrl: string | undefined): string {
  if (!baseUrl || !recordedOrigin) return url;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== recordedOrigin) return url;
    const base = new URL(baseUrl);
    return `${base.origin}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

function originOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
}

export function selectTests(raw: unknown, options: { grep?: string; baseUrl?: string } = {}): LoadResult {
  const parsed = PlansFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `Not a Pathfinder plans file: ${issue.path.join('.') || 'file'} — ${issue.message}` };
  }

  const needle = options.grep?.toLowerCase();
  const runnable: RunnableTest[] = [];
  const skipped: SkippedTest[] = [];

  for (const tc of parsed.data.testCases) {
    if (needle && !tc.title.toLowerCase().includes(needle)) continue;
    if (tc.quarantined) {
      skipped.push({ id: tc.id, title: tc.title, reason: 'quarantined in the extension' });
      continue;
    }
    // The promoted preplan is the plan that last PASSED; a cached plan is only
    // the most recent one planned. Prefer the one with evidence behind it.
    const steps = (tc.preplan?.length ? tc.preplan : parsed.data.plans[tc.id]) as ExecutionStep[] | undefined;
    if (!steps || steps.length === 0) {
      skipped.push({ id: tc.id, title: tc.title, reason: NO_PLAN_REASON });
      continue;
    }
    const recordedOrigin = originOf(tc.startUrl);
    runnable.push({
      id: tc.id,
      title: tc.title,
      startUrl: tc.startUrl ? rebase(tc.startUrl, recordedOrigin, options.baseUrl) : undefined,
      steps: [...steps]
        .sort((a, b) => a.order - b.order)
        .map((s) =>
          s.action === 'navigate' && s.value && /^https?:/i.test(s.value)
            ? { ...s, value: rebase(s.value, recordedOrigin, options.baseUrl) }
            : s
        ),
    });
  }

  return { ok: true, selection: { runnable, skipped } };
}
