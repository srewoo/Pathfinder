/** Aggregation and formatting for the planner A/B tier. Pure — no I/O. */

export type Mode = 'selector' | 'index';

export interface SampleResult {
  flow: string;
  mode: Mode;
  sample: number;
  /** The planner said it finished. */
  claimedDone: boolean;
  /** Ground truth after planning. */
  reached: boolean;
  /** The recorded plan, replayed on a fresh page, ran every step and reached the goal. */
  replayed: boolean;
  steps: number;
  indexMisses: number;
  rejectedSteps: number;
  failedExecutions: number;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  ms: number;
  failureReason?: string;
  error?: string;
  /** The plan as recorded — for diagnosing a result, never scored. */
  planSteps?: string[];
}

export interface ModeTotals {
  plans: number;
  reached: number;
  falseClaims: number;
  replayed: number;
  indexMisses: number;
  rejectedSteps: number;
  failedExecutions: number;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  ms: number;
  errored: number;
}

export function totals(results: readonly SampleResult[], mode: Mode): ModeTotals {
  const rs = results.filter((r) => r.mode === mode);
  const sum = (f: (r: SampleResult) => number) => rs.reduce((a, r) => a + f(r), 0);
  return {
    plans: rs.length,
    reached: rs.filter((r) => r.reached).length,
    falseClaims: rs.filter((r) => r.claimedDone && !r.reached).length,
    replayed: rs.filter((r) => r.replayed).length,
    indexMisses: sum((r) => r.indexMisses),
    rejectedSteps: sum((r) => r.rejectedSteps),
    failedExecutions: sum((r) => r.failedExecutions),
    aiCalls: sum((r) => r.aiCalls),
    inputTokens: sum((r) => r.inputTokens),
    outputTokens: sum((r) => r.outputTokens),
    ms: sum((r) => r.ms),
    errored: rs.filter((r) => r.error).length,
  };
}

const avg = (n: number, d: number) => (d === 0 ? '—' : (n / d).toFixed(1));
const frac = (n: number, d: number) => `${n}/${d}`;

export function formatReport(results: readonly SampleResult[], header: string): string {
  const s = totals(results, 'selector');
  const i = totals(results, 'index');
  const row = (label: string, a: string, b: string) => `| ${label} | ${a} | ${b} |`;
  const lines = [
    header,
    '',
    row('Metric', 'selector (today)', 'index (new)'),
    '|---|---|---|',
    row('Goal reached (ground truth)', frac(s.reached, s.plans), frac(i.reached, i.plans)),
    row('Replay passed on fresh page', frac(s.replayed, s.plans), frac(i.replayed, i.plans)),
    row('Claimed done but goal not reached', frac(s.falseClaims, s.plans), frac(i.falseClaims, i.plans)),
    row('Unresolvable element refs', '— (n/a)', String(i.indexMisses)),
    row('Replies refused (vacuous assert, keyless press)', String(s.rejectedSteps), String(i.rejectedSteps)),
    row('Steps that failed to execute', String(s.failedExecutions), String(i.failedExecutions)),
    row('AI calls / plan', avg(s.aiCalls, s.plans), avg(i.aiCalls, i.plans)),
    row('Input tokens / plan', avg(s.inputTokens, s.plans), avg(i.inputTokens, i.plans)),
    row('Seconds / plan', avg(s.ms / 1000, s.plans), avg(i.ms / 1000, i.plans)),
    row('Errored (provider/harness)', String(s.errored), String(i.errored)),
    '',
    '| Flow | Mode | Reached | Replayed | Misses | Failed steps | Calls | Note |',
    '|---|---|---|---|---|---|---|---|',
    ...results.map((r) =>
      `| ${r.flow}#${r.sample} | ${r.mode} | ${r.reached ? '✓' : '✗'} | ${r.replayed ? '✓' : '✗'} | ${r.indexMisses} | ${r.failedExecutions} | ${r.aiCalls} | ${(r.error ?? r.failureReason ?? '').slice(0, 70).replace(/\|/g, '/')} |`
    ),
  ];
  return lines.join('\n');
}
