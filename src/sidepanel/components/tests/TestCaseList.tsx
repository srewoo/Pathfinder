import { useState } from 'react';
import { Play, Trash2, ChevronDown, ChevronRight, Repeat, Table2, MoreHorizontal, Wand2 } from 'lucide-react';
import { MenuButton } from '../shared/MenuButton';
import type { TestCase } from '../../../storage/schemas';
import { Badge } from '../shared/Badge';
import { StatusIndicator } from '../shared/StatusIndicator';
import { Button } from '../shared/Button';
import { StepConfidenceDot, StepConfidenceLegend } from '../shared/StepConfidence';
import { summarizeGrounding } from '../../../core/test-gen/step-confidence';
import { RetryTestModal } from './RetryTestModal';
import { useTestStore, type LiveStepResult } from '../../stores/test-store';

interface TestCaseListProps {
  testCases: TestCase[];
  selectedTestIds: string[];
  runningTestIds: string[];
  liveStepResults: Record<string, LiveStepResult[]>;
  onRun: (id: string) => void;
  onDelete: (id: string) => void;
  onRegenerate: (id: string, context: string) => void;
  onToggleSelection: (id: string) => void;
  onSelectAll: () => void;
  onSelectFailed: () => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
}

export function TestCaseList({
  testCases,
  selectedTestIds,
  runningTestIds,
  liveStepResults,
  onRun,
  onDelete,
  onRegenerate,
  onToggleSelection,
  onSelectAll,
  onSelectFailed,
  onClearSelection,
  onDeleteSelected,
}: TestCaseListProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [regenerateTarget, setRegenerateTarget] = useState<{id: string, name: string} | null>(null);
  const { checkStability, setQuarantined, stabilitySummaries } = useTestStore();
  const [confirmingBulkDelete, setConfirmingBulkDelete] = useState(false);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  if (testCases.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <p className="text-xs text-text-secondary font-medium">No test cases yet</p>
        <p className="text-2xs text-text-muted mt-1">
          Generate them from the Flows tab, or add a one-line check above
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {testCases.length > 0 && (
        <div className="space-y-1">
          {/* The list's name and selection state on one line, its selection
              actions on the next: grouped, and never clipped in a narrow panel. */}
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-medium text-text-primary">
              Test cases <span className="font-mono text-text-muted">{testCases.length}</span>
            </h3>
            <span className="text-2xs text-text-muted"><span className="font-mono">{selectedTestIds.length}</span> selected</span>
          </div>
          <div className="flex flex-wrap items-center gap-1 pb-1">
              <Button variant="ghost" size="xs" onClick={onSelectAll}>
                Select all
              </Button>
              <Button variant="ghost" size="xs" onClick={onSelectFailed}>
                Select failed
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => { onClearSelection(); setConfirmingBulkDelete(false); }}
                disabled={selectedTestIds.length === 0}
              >
                Clear
              </Button>
              {confirmingBulkDelete ? (
                <>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-error-text hover:text-error-text"
                    icon={<Trash2 size={14} />}
                    onClick={() => { onDeleteSelected(); setConfirmingBulkDelete(false); }}
                  >
                    Confirm delete {selectedTestIds.length}
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setConfirmingBulkDelete(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-error-text hover:text-error-text"
                  icon={<Trash2 size={14} />}
                  onClick={() => setConfirmingBulkDelete(true)}
                  disabled={selectedTestIds.length === 0}
                >
                  Delete
                </Button>
              )}
          </div>
          <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
          {testCases.map((tc) => {
            const isExpanded = expanded.has(tc.id);
            const isRunning = runningTestIds.includes(tc.id);
            const liveSteps = liveStepResults[tc.id] ?? [];
            const isSelected = selectedTestIds.includes(tc.id);

            return (
              <div
                key={tc.id}
                className="bg-surface-2"
              >
                <div className="flex items-start gap-2 px-2.5 py-2">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggleSelection(tc.id)}
                    disabled={isRunning}
                    aria-label={`Select test ${tc.title}`}
                    className="h-3.5 w-3.5 mt-1 rounded border-border bg-surface-1 text-primary-text focus:ring-primary/50"
                  />
                  <span className="mt-0.5"><StatusIndicator status={isRunning ? 'running' : tc.status} /></span>
                  {/* Title on its own line; the chips that describe it sit under it. */}
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    className="flex-1 min-w-0 text-left"
                    onClick={() => toggle(tc.id)}
                  >
                    <span className="flex items-start gap-1">
                      <span className="text-xs text-text-primary line-clamp-2">{tc.title}</span>
                      {isExpanded ? (
                        <ChevronDown size={14} className="text-text-muted flex-shrink-0 mt-0.5" />
                      ) : (
                        <ChevronRight size={14} className="text-text-muted flex-shrink-0 mt-0.5" />
                      )}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge variant={tc.type} className="flex-shrink-0">
                      {tc.type}
                    </Badge>
                    <Badge variant="neutral" className="flex-shrink-0">
                      {tc.source}
                    </Badge>
                    {tc.executionPresetName && (
                      <Badge variant="info" className="flex-shrink-0">
                        {tc.executionPresetName}
                      </Badge>
                    )}
                    {tc.dataSet && tc.dataSet.rows.length > 0 && (
                      <Badge variant="neutral" className="flex-shrink-0">
                        {tc.dataSet.rows.length} rows
                      </Badge>
                    )}
                    {tc.quarantined && (
                      <Badge variant="warning" className="flex-shrink-0">
                        Quarantined
                      </Badge>
                    )}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {/* One labelled action on the row; the rest are named in a menu. */}
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Play size={14} />}
                      onClick={() => onRun(tc.id)}
                      disabled={runningTestIds.length > 0}
                      title="Run this test"
                    >
                      Run
                    </Button>
                    <MenuButton
                      label={`More actions for ${tc.title}`}
                      icon={MoreHorizontal}
                      iconOnly
                      items={[
                        {
                          id: 'stability',
                          label: 'Check stability',
                          description: 'Run 3× and quarantine it if the outcome changes',
                          icon: Repeat,
                          onSelect: () => checkStability(tc.id),
                          disabled: runningTestIds.length > 0,
                        },
                        {
                          id: 'regenerate',
                          label: 'Regenerate steps',
                          description: 'Rewrite the steps with extra context',
                          icon: Wand2,
                          onSelect: () => setRegenerateTarget({ id: tc.id, name: tc.title }),
                          disabled: isRunning,
                        },
                        {
                          id: 'delete',
                          label: 'Delete test',
                          icon: Trash2,
                          tone: 'danger',
                          onSelect: () => {
                            if (confirm(`Delete "${tc.title}"?`)) onDelete(tc.id);
                          },
                          disabled: isRunning,
                        },
                      ]}
                    />
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-3 pb-2.5 border-t border-border bg-surface-1">
                    <p className="text-2xs text-text-secondary mt-2">{tc.description}</p>
                    {(tc.personaLabel || tc.requiresAuthenticatedSession) && (
                      <p className="text-2xs text-text-muted mt-1">
                        {tc.personaLabel ? `Persona: ${tc.personaLabel}` : 'Preset applied'}
                        {tc.requiresAuthenticatedSession ? ' • Authenticated session required' : ''}
                      </p>
                    )}
                    {tc.startUrl && (
                      <p className="text-2xs text-text-muted font-mono mt-2 truncate">{tc.startUrl}</p>
                    )}

                    {stabilitySummaries[tc.id] && (
                      <p className="text-2xs text-text-muted mt-2">
                        Stability: {stabilitySummaries[tc.id]}
                      </p>
                    )}

                    {tc.quarantined && (
                      <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 p-2.5">
                        <p className="text-2xs text-warning-text">
                          Excluded from suite runs: this test produced different outcomes across
                          identical runs. Running it directly still works.
                        </p>
                        <button
                          type="button"
                          onClick={() => setQuarantined(tc.id, false)}
                          className="text-2xs text-text-muted hover:text-text-primary flex-shrink-0"
                        >
                          Release
                        </button>
                      </div>
                    )}

                    <DataSetEditor testCase={tc} />

                    {tc.setupSteps && tc.setupSteps.length > 0 && (
                      <div className="mt-2 rounded-lg border border-info/20 bg-info/5 p-2.5">
                        <p className="text-2xs font-medium text-text-primary">Setup block</p>
                        <ol className="mt-1 space-y-0.5">
                          {tc.setupSteps.map((step, index) => (
                            <li key={`${tc.id}-setup-${index}`} className="text-2xs text-text-secondary flex gap-1.5">
                              <span className="font-mono text-info-text">{index + 1}.</span>
                              <span>{step}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {liveSteps.length > 0 && (
                      <div className="mt-2 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-2xs font-medium text-text-primary">Live execution</p>
                          <Badge variant="neutral">{liveSteps.length} steps</Badge>
                        </div>
                        <div className="mt-2 space-y-1">
                          {liveSteps.map((step) => (
                            <div key={`${tc.id}-${step.stepOrder}`} className="flex items-start gap-2 text-2xs">
                              <StatusIndicator status={step.status} size={14} />
                              <span className="font-mono text-text-secondary">{step.action}</span>
                              <span className="text-text-primary flex-1">{step.description}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {tc.steps && tc.steps.length > 0 && (
                      <>
                        {tc.stepConfidence && tc.stepConfidence.length > 0 && (
                          <div className="mt-2 space-y-1">
                            <StepConfidenceLegend confidences={tc.stepConfidence} />
                            {(() => {
                              // Counted, not just dotted. "Every step here is a
                              // guess" was visible only to someone reading each
                              // dot individually.
                              const grounding = summarizeGrounding(tc.stepConfidence);
                              return grounding.allInferred ? (
                                <p className="text-2xs text-warning-text">
                                  No step targets an element exploration recorded. If this fails,
                                  it is likely the test, not the app. Explore this page and
                                  regenerate.
                                </p>
                              ) : (
                                <>
                                  <p className="text-2xs text-text-muted">{grounding.label}</p>
                                  {/* Kept separate from element grounding: a
                                      test can find every control and still be
                                      asserting an outcome nobody documented. */}
                                  {grounding.noDocumentationSupport && (
                                    <p className="text-2xs text-text-muted">
                                      No documentation backs this test’s expectations: they were
                                      inferred from what the app did, not from what it should do.
                                    </p>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                        )}
                        <ol className="mt-1.5 space-y-0.5">
                          {tc.steps.map((step, i) => (
                            <li key={i} className="text-2xs text-text-muted flex gap-1.5 items-start">
                              <span className="text-primary-text font-mono">{i + 1}.</span>
                              {tc.stepConfidence?.[i] && (
                                <span className="mt-[3px]">
                                  <StepConfidenceDot confidence={tc.stepConfidence[i]} />
                                </span>
                              )}
                              <span className="min-w-0">
                                {step}
                                {tc.stepLocators?.[i] && (
                                  <code
                                    className="block mt-0.5 font-mono text-2xs text-text-secondary break-all"
                                    title="Locator captured during exploration"
                                  >
                                    {tc.stepLocators[i]}
                                  </code>
                                )}
                              </span>
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </div>
      )}

      <RetryTestModal
        isOpen={regenerateTarget !== null}
        testCaseName={regenerateTarget?.name ?? ''}
        onClose={() => setRegenerateTarget(null)}
        onSubmit={(context) => {
          if (regenerateTarget) {
            onRegenerate(regenerateTarget.id, context);
            setRegenerateTarget(null);
          }
        }}
      />
    </div>
  );
}


/**
 * Paste CSV to run this test once per row.
 *
 * Parse errors are rendered here rather than swallowed: the parser is
 * deliberately strict (a column name that is not a valid placeholder would
 * silently type "{{user email}}" into a field), and strictness that fails
 * quietly is indistinguishable from a broken feature.
 */
function DataSetEditor({ testCase }: { testCase: TestCase }) {
  const { attachDataSet, clearDataSet, datasetErrors } = useTestStore();
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState(() =>
    testCase.dataSet
      ? [testCase.dataSet.columns.join(','), ...testCase.dataSet.rows.map((r) => r.join(','))].join('\n')
      : ''
  );
  const errors = datasetErrors[testCase.id] ?? [];

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-2xs text-text-muted hover:text-text-primary"
      >
        <Table2 size={14} />
        Test data (CSV)
        {testCase.dataSet ? ` (${testCase.dataSet.rows.length} rows)` : ''}
      </button>

      {open && (
        <div className="mt-1.5 space-y-1.5">
          <textarea
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
            rows={4}
            placeholder={'email,password\na@b.com,secret\nc@d.com,hunter2'}
            className="w-full bg-surface-3 border border-border rounded-lg px-2 py-1.5 text-2xs text-text-primary placeholder-text-muted outline-none focus:border-primary transition-colors resize-none font-mono"
          />
          <p className="text-2xs text-text-muted">
            First row is the header. Reference a column in any step value as{' '}
            <span className="font-mono">{'{{column}}'}</span>.
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="xs"
              disabled={!csv.trim()}
              onClick={() => attachDataSet(testCase.id, csv)}
            >
              Attach
            </Button>
            {testCase.dataSet && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setCsv('');
                  void clearDataSet(testCase.id);
                }}
              >
                Remove
              </Button>
            )}
          </div>
          {errors.length > 0 && (
            <ul className="space-y-0.5">
              {errors.map((e, i) => (
                <li key={i} className="text-2xs text-error-text">
                  • {e}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
