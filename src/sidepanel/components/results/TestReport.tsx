import { useState } from "react";
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { TestResult } from '../../../storage/schemas';
import { verdictWithReason, isIncomplete, retrySummary } from '../../../core/report/result-adapter';
import { StatusIndicator } from '../shared/StatusIndicator';
import { FailureDetail } from './FailureDetail';

interface TestReportProps {
  results: TestResult[];
}

export function TestReport({ results }: TestReportProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  return (
    // The ledger: one surface, one row per result, hairline seams. Status is the
    // icon and the word; only a row that did not pass sits a step deeper.
    <div className="rounded-lg border border-border divide-y divide-border overflow-hidden bg-surface-2">
      {results.map((result) => {
        const isExpanded = expanded.has(result.id);
        const hasFailed = result.status !== 'passed';
        // The canonical assessment, not the raw status: a result that passed its
        // steps but needed two locators healed is not green.
        const { verdict, reason } = verdictWithReason(result);
        const running = isIncomplete(result);
        // Shown beside the verdict, not folded into it: needing a retry is a
        // diagnostic about stability, not a review requirement.
        const retry = retrySummary(result);

        return (
          <div
            key={result.id}
            className={
              running || verdict === 'PASS' ? '' : verdict === 'NEEDS_REVIEW' ? 'bg-warning-dim' : 'bg-error-dim'
            }
          >
            <button
              type="button"
              aria-expanded={isExpanded}
              className="w-full flex items-center gap-2 px-3 py-2.5 text-left hover:bg-surface-3/60 active:bg-surface-3/60 transition-colors"
              onClick={() => toggle(result.id)}
            >
              <StatusIndicator status={result.status} size={14} />
              <span className="flex-1 text-xs font-medium text-text-primary truncate">
                {result.testCaseTitle}
              </span>
              {verdict === 'NEEDS_REVIEW' && !running && (
                // Labelled, not just tinted: the distinction has to survive for
                // someone who cannot rely on colour.
                <span
                  className="flex-shrink-0 text-2xs font-medium px-1.5 py-px rounded-sm border border-border-light bg-warning-dim text-warning-text"
                  title={reason}
                >
                  Needs review
                </span>
              )}
              {retry?.retriedToPass && !running && (
                // A first-attempt pass and a third-attempt pass read identically
                // without this, which hides the clearest flakiness signal a run
                // produces.
                <span
                  className="flex-shrink-0 text-2xs font-medium px-1.5 py-px rounded-sm border border-border-light bg-info-dim text-info-text"
                  title={`${retry.label}. Earlier attempts failed; this test may be unstable.`}
                >
                  Retried
                </span>
              )}
              {result.duration !== undefined && (
                // A measured value: the instrument's face, tabular, with its unit.
                <span className="text-2xs font-mono text-text-muted flex-shrink-0">
                  {(result.duration / 1000).toFixed(1)}s
                </span>
              )}
              {isExpanded ? (
                <ChevronDown size={14} className="text-text-muted flex-shrink-0" />
              ) : (
                <ChevronRight size={14} className="text-text-muted flex-shrink-0" />
              )}
            </button>

            {isExpanded && (
              <div className="px-3 border-t border-border bg-surface-1">
                {verdict === 'NEEDS_REVIEW' && !running && (
                  // A badge says there is something to look at; only the reason
                  // says what, and without it the verdict is not actionable.
                  <p className="py-2 text-2xs text-warning-text">{reason}</p>
                )}
                {retry && (
                  <div className="py-2 space-y-1">
                    <p className="text-2xs text-text-secondary">{retry.label}</p>
                    {(result.attempts ?? []).map((a) => (
                      <p key={a.attempt} className="text-2xs text-text-muted">
                        Attempt {a.attempt + 1}: {a.status}
                        {a.failedStepOrder !== undefined ? ` at step ${a.failedStepOrder}` : ''}
                        {a.healedLocators > 0 ? `, ${a.healedLocators} locator(s) healed` : ''}
                        {a.freshPlan ? ', replanned' : a.timeoutMultiplier > 1 ? ', longer timeouts' : ''}
                        {a.failedStepError ? `: ${a.failedStepError}` : ''}
                      </p>
                    ))}
                  </div>
                )}
                {hasFailed ? (
                  <FailureDetail result={result} />
                ) : (
                  <div className="py-2">
                    <p className="text-2xs text-text-muted">
                      Completed {result.steps.length} steps successfully
                    </p>
                    <div className="mt-1.5 space-y-0.5">
                      {result.steps.map((step, i) => (
                        <div key={i} className="flex items-center gap-1.5 text-2xs text-text-muted">
                          <StatusIndicator status="passed" size={14} />
                          <span>{step.step.description}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
