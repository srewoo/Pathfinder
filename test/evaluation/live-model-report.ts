/**
 * Text rendering of live-model results.
 *
 * Every count is printed beside its denominator, and a rate with nothing to
 * divide by is printed as "n/a" rather than 0% or 100% — the same rule the other
 * tiers follow, because a bare percentage is the easiest number to overread.
 */
import { rate, type LiveModelResults, type Tally } from './live-model-scoring';

const pct = (n: number, d: number): string => {
  const r = rate(n, d);
  return r === undefined ? 'n/a' : `${r}%`;
};

const GATE_TEXT: Record<LiveModelResults['falsePositiveGate'], string> = {
  pass: 'PASS',
  fail: '**FAIL**',
  'not-evaluable': 'NOT EVALUABLE — no plan ran to a verdict on the working app',
};

function totalsTable(t: Tally, planned: number): string[] {
  const detectable = t.detected + t.missed;
  return [
    '| Measure | Count | Denominator |',
    '|---|---|---|',
    `| Plans attempted | ${t.attempted} | ${planned} planned samples |`,
    `| Parseable | ${t.attempted - t.unparseable - t.errored} | ${t.attempted} attempted |`,
    `| Executable and reached a verdict | ${t.executable} | ${t.attempted} attempted (${pct(t.executable, t.attempted)}) |`,
    `| Seeded defect detected | ${t.detected} | ${detectable} executable plans that passed the working app (${pct(t.detected, detectable)}) |`,
    `| Seeded defect missed | ${t.missed} | ${detectable} executable plans that passed the working app |`,
    `| False positives | ${t.falsePositives} | ${t.executable} executable plans (${pct(t.falsePositives, t.executable)}) |`,
    `| Not executable on the working app | ${t.notExecutable} | ${t.attempted} attempted |`,
    `| Unparseable reply | ${t.unparseable} | ${t.attempted} attempted |`,
    `| Errored (no plan to judge) | ${t.errored} | ${t.attempted} attempted |`,
    `| Not run (spend cap) | ${t.notRun} | ${planned} planned samples |`,
  ];
}

function usageLine(u: LiveModelResults['usage']): string {
  const cost = u.pricingUnknown
    ? 'cost unknown (no published price for this model — the spend cap could not be enforced)'
    : `~$${u.estimatedUsd.toFixed(4)}`;
  const cap = u.budgetUsd === null ? 'no cap' : `cap $${u.budgetUsd.toFixed(2)}`;
  const partial = u.budgetExhausted ? ' — **cap reached, run is partial**' : '';
  return `Model usage: ${u.calls} call(s), ${cost}, ${cap}${partial}`;
}

/** The results section of a live-model report. */
export function formatResults(results: LiveModelResults): string[] {
  const t = results.totals;
  const lines = [
    '',
    '## Totals',
    '',
    ...totalsTable(t, results.planned),
    '',
    `Gate — zero false positives: ${GATE_TEXT[results.falsePositiveGate]} (${t.falsePositives} of ${t.executable})`,
    usageLine(results.usage),
    '',
    '## Per scenario',
    '',
    '| Scenario | Samples | Executable | Detected | Missed | False pos. | Not exec. | Unparse. | Errored |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const s of results.perScenario) {
    lines.push(
      `| ${s.scenarioId} | ${s.attempted} | ${s.executable} | ${s.detected} | ${s.missed} | ` +
        `${s.falsePositives} | ${s.notExecutable} | ${s.unparseable} | ${s.errored} |`
    );
  }

  const attention = results.records.filter(
    (r) => r.outcome === 'false-positive' || r.outcome === 'errored'
  );
  if (attention.length > 0) {
    lines.push('', '## Needs attention', '');
    for (const r of attention) {
      lines.push(`- \`${r.scenarioId}\` sample ${r.sample}: ${r.outcome} — ${r.detail}`);
    }
  }
  return lines;
}
