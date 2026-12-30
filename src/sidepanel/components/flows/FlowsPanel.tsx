import { useEffect, useState } from "react";
import { GitBranch, ChevronDown, ChevronRight, Wand2, Trash2, Loader2, CheckSquare, Square, MoreHorizontal } from 'lucide-react';
import { MenuButton } from '../shared/MenuButton';
import { getAllFlows, deleteFlow } from '../../../core/flow/flow-store';
import { loadGraph } from '../../../core/explorer/interaction-graph';
import { testCaseDB, testResultDB } from '../../../storage/indexed-db';
import { flowProvenance, type FlowProvenance } from '../../../core/flow/flow-provenance';
import { FlowProvenancePanel } from './FlowProvenance';
import type { Flow } from '../../../storage/schemas';
import { groupFlows, type FlowGroupId } from '../../../core/flow/flow-groups';
import { Button } from '../shared/Button';
import { Badge } from '../shared/Badge';
import { useTestStore } from '../../stores/test-store';
import { useExplorerStore } from '../../stores/explorer-store';
import { useNavigationStore } from '../../stores/navigation-store';

export function FlowsPanel() {
  const [flows, setFlows] = useState<Flow[]>([]);
  /**
   * Provenance per flow, computed once per load rather than per card: it needs
   * the graph, every test case and every result, and reading those inside the
   * list would do it once per flow.
   */
  const [provenance, setProvenance] = useState<Map<string, FlowProvenance>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ mode: 'all' | 'selected'; done: number; total: number } | null>(null);
  const [selectedFlowIds, setSelectedFlowIds] = useState<Set<string>>(new Set());
  /** Groups the user has opened or closed; absent means the group's default. */
  const [groupOpen, setGroupOpen] = useState<Partial<Record<FlowGroupId, boolean>>>({});
  const { generateTestsForFlow } = useTestStore();
  const learnFlows = useExplorerStore((s) => s.learnFlows);
  const isLearningFlows = useExplorerStore((s) => s.isLearningFlows);
  const hasGraph = useExplorerStore((s) => Boolean(s.graph));
  const learnError = useExplorerStore((s) => s.error);
  const goTo = useNavigationStore((s) => s.setActiveTab);

  useEffect(() => {
    loadFlows();
    // Know whether exploration data exists (gates the Learn Flows CTA).
    useExplorerStore.getState().loadData();
  }, []);

  // The Learn Flows action lives here now; reload the list when it finishes
  // (the explorer store clears isLearningFlows when FLOWS_LEARNED arrives).
  useEffect(() => {
    if (!isLearningFlows) loadFlows();
  }, [isLearningFlows]);

  const loadFlows = async () => {
    const all = await getAllFlows();
    setFlows(all);

    const [graph, tests, results] = await Promise.all([
      loadGraph().catch(() => undefined),
      testCaseDB.getAll().catch(() => []),
      testResultDB.getAll().catch(() => []),
    ]);
    const edges = graph?.edges ?? [];
    setProvenance(
      new Map(all.map((f) => [f.flowId, flowProvenance(f, { edges, tests, results })]))
    );
  };

  const handleDelete = async (flowId: string) => {
    await deleteFlow(flowId);
    setFlows((prev) => prev.filter((f) => f.flowId !== flowId));
    setSelectedFlowIds((prev) => { const n = new Set(prev); n.delete(flowId); return n; });
  };

  const handleGenerate = async (flowId: string) => {
    setGenerating(flowId);
    await generateTestsForFlow(flowId);
    setGenerating(null);
  };

  const runGeneration = async (mode: 'all' | 'selected', targets: Flow[]) => {
    if (targets.length === 0) return;
    setProgress({ mode, done: 0, total: targets.length });
    try {
      for (let i = 0; i < targets.length; i++) {
        setGenerating(targets[i].flowId);
        await generateTestsForFlow(targets[i].flowId);
        setProgress((p) => (p ? { ...p, done: i + 1 } : p));
      }
    } finally {
      setGenerating(null);
      setProgress(null);
    }
  };

  const handleGenerateSelected = () =>
    runGeneration('selected', flows.filter((f) => selectedFlowIds.has(f.flowId)));

  /** Above this many flows, generating for all of them is confirmed first. */
  const CONFIRM_GENERATE_ALL_ABOVE = 10;
  const handleGenerateAll = () => {
    if (
      flows.length > CONFIRM_GENERATE_ALL_ABOVE &&
      !window.confirm(`Generate tests for all ${flows.length} flows? Each flow makes at least one AI call.`)
    ) {
      return;
    }
    void runGeneration('all', flows);
  };

  const groups = groupFlows(flows);
  const workflowFlows = groups.find((g) => g.id === 'workflows')?.flows ?? [];
  const handleGenerateWorkflows = () => runGeneration('all', workflowFlows);

  const selectGroup = (ids: string[]) =>
    setSelectedFlowIds((prev) => {
      const next = new Set(prev);
      const allIn = ids.every((id) => next.has(id));
      for (const id of ids) allIn ? next.delete(id) : next.add(id);
      return next;
    });

  const handleDeleteSelected = async () => {
    const ids = Array.from(selectedFlowIds);
    if (ids.length === 0) return;
    const ok = window.confirm(
      `Delete ${ids.length} selected flow${ids.length === 1 ? '' : 's'}? This cannot be undone.`
    );
    if (!ok) return;
    await Promise.all(ids.map((id) => deleteFlow(id)));
    setFlows((prev) => prev.filter((f) => !selectedFlowIds.has(f.flowId)));
    setSelectedFlowIds(new Set());
  };

  const handleDeleteAll = async () => {
    if (flows.length === 0) return;
    const ok = window.confirm(
      `Delete ALL ${flows.length} flows? This cannot be undone.`
    );
    if (!ok) return;
    await Promise.all(flows.map((f) => deleteFlow(f.flowId)));
    setFlows([]);
    setSelectedFlowIds(new Set());
  };

  const toggleSelect = (flowId: string) => {
    setSelectedFlowIds((prev) => {
      const next = new Set(prev);
      next.has(flowId) ? next.delete(flowId) : next.add(flowId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedFlowIds.size === flows.length) {
      setSelectedFlowIds(new Set());
    } else {
      setSelectedFlowIds(new Set(flows.map((f) => f.flowId)));
    }
  };

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const isGenerating = Boolean(generating);
  const allSelected = flows.length > 0 && selectedFlowIds.size === flows.length;
  const someSelected = selectedFlowIds.size > 0 && !allSelected;

  const learnButton = (
    <Button
      variant={flows.length === 0 ? 'primary' : 'secondary'}
      size="xs"
      loading={isLearningFlows}
      icon={<GitBranch size={14} />}
      onClick={learnFlows}
      disabled={isLearningFlows || !hasGraph}
      title={hasGraph ? 'Learn user flows from exploration + knowledge' : 'Explore the app first'}
    >
      {isLearningFlows ? 'Learning…' : flows.length === 0 ? 'Learn flows from exploration' : 'Re-learn flows'}
    </Button>
  );

  if (flows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 py-12 text-center px-4">
        <GitBranch size={32} className="text-text-muted mb-3" />
        <p className="text-xs font-medium text-text-secondary">No flows learned yet</p>
        {hasGraph ? (
          <>
            <p className="text-2xs text-text-muted mt-1 mb-3">
              Exploration data is ready. Learn flows in one click. Captures every page, form, modal, and feature tab.
            </p>
            {learnButton}
          </>
        ) : (
          <button
            type="button"
            onClick={() => goTo('explore')}
            className="text-2xs text-primary-text underline decoration-border-light hover:decoration-current mt-1 py-1.5"
          >
            Start an exploration on the Explore tab first
          </button>
        )}
        {learnError && <p className="text-2xs text-error-text mt-3 max-w-xs">{learnError}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-3">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-text-primary">Learned flows</h2>
          <p className="text-2xs text-text-muted mt-0.5">{flows.length} flows. Generate test cases from them below.</p>
        </div>
        {learnButton}
      </div>

      {learnError && (
        <div className="p-2.5 bg-error/10 border border-error/20 rounded-lg">
          <p className="text-xs text-error-text">{learnError}</p>
        </div>
      )}

      {/* Bulk action bar */}
      {/* Wraps onto a second row in a narrow panel instead of overlapping. */}
      <div className="flex flex-wrap items-center gap-2 bg-surface-2 border border-border rounded-lg px-2.5 py-2">
        <button
          onClick={toggleSelectAll}
          className="flex items-center gap-1.5 h-8 px-1 rounded text-2xs text-text-secondary hover:text-text-primary active:text-text-primary flex-shrink-0"
          disabled={isGenerating}
          title={allSelected ? 'Deselect all' : 'Select all'}
        >
          {allSelected ? (
            <CheckSquare size={14} className="text-primary-text" />
          ) : someSelected ? (
            <CheckSquare size={14} className="text-primary-text opacity-50" />
          ) : (
            <Square size={14} className="text-text-muted" />
          )}
          <span className="font-medium">
            {selectedFlowIds.size > 0 ? `${selectedFlowIds.size} selected` : 'Select all'}
          </span>
        </button>

        <div className="flex-1 min-w-0" />

        <Button
          variant={selectedFlowIds.size > 0 ? 'primary' : 'ghost'}
          size="xs"
          loading={progress?.mode === 'selected'}
          icon={<Wand2 size={14} />}
          onClick={handleGenerateSelected}
          disabled={isGenerating || selectedFlowIds.size === 0}
          title="Generate test cases for the selected flows"
        >
          {progress?.mode === 'selected'
            ? `Generating ${progress.done}/${progress.total}…`
            : selectedFlowIds.size > 0
              ? `Generate tests (${selectedFlowIds.size})`
              : 'Generate tests'}
        </Button>

        {/* With nothing ticked, the primary action covers the workflows only:
            the flows worth an AI call, and a bounded number of them. */}
        {selectedFlowIds.size === 0 && workflowFlows.length > 0 && workflowFlows.length < flows.length && (
          <Button
            variant="primary"
            size="xs"
            loading={progress?.mode === 'all'}
            icon={<Wand2 size={14} />}
            onClick={handleGenerateWorkflows}
            disabled={isGenerating}
            title="Generate test cases for the workflow flows"
          >
            {progress?.mode === 'all'
              ? `Generating ${progress.done}/${progress.total}…`
              : `Generate for workflows (${workflowFlows.length})`}
          </Button>
        )}

        <Button
          variant={selectedFlowIds.size === 0 && workflowFlows.length === flows.length ? 'primary' : 'secondary'}
          size="xs"
          loading={progress?.mode === 'all' && workflowFlows.length === flows.length}
          icon={<Wand2 size={14} />}
          onClick={handleGenerateAll}
          disabled={isGenerating}
          title="Generate test cases for every flow"
        >
          {`Generate all (${flows.length})`}
        </Button>

        <Button
          variant="danger"
          size="xs"
          icon={<Trash2 size={14} />}
          onClick={selectedFlowIds.size > 0 ? handleDeleteSelected : handleDeleteAll}
          disabled={isGenerating}
          title={selectedFlowIds.size > 0 ? `Delete ${selectedFlowIds.size} selected flow${selectedFlowIds.size === 1 ? '' : 's'}` : 'Delete all flows'}
        >
          {selectedFlowIds.size > 0 ? `Delete flows (${selectedFlowIds.size})` : 'Delete all flows'}
        </Button>
      </div>

      {/* Flow list */}
      {groups.map((group) => {
        const open = groupOpen[group.id] ?? group.defaultOpen;
        const ids = group.flows.map((f) => f.flowId);
        const selectedInGroup = ids.filter((id) => selectedFlowIds.has(id)).length;
        return (
      <section key={group.id} aria-label={group.title} className="space-y-1.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setGroupOpen((prev) => ({ ...prev, [group.id]: !open }))}
            className="flex-1 flex items-center gap-1.5 min-h-8 text-left min-w-0"
          >
            {open ? <ChevronDown size={14} className="text-text-muted flex-shrink-0" /> : <ChevronRight size={14} className="text-text-muted flex-shrink-0" />}
            <span className="text-xs font-medium text-text-primary">{group.title}</span>
            <span className="font-mono text-2xs text-text-muted">{group.flows.length}</span>
            <span className="text-2xs text-text-muted truncate">{group.hint}</span>
          </button>
          <button
            type="button"
            onClick={() => selectGroup(ids)}
            disabled={isGenerating}
            className="h-8 px-2 rounded text-2xs text-text-secondary hover:text-text-primary hover:bg-surface-3 flex-shrink-0"
          >
            {selectedInGroup === ids.length ? 'Deselect group' : selectedInGroup > 0 ? `Select group (${selectedInGroup}/${ids.length})` : 'Select group'}
          </button>
        </div>
        {open && group.flows.map((flow) => {
          const isExpanded = expanded.has(flow.flowId);
          const isThisGenerating = generating === flow.flowId;
          const isSelected = selectedFlowIds.has(flow.flowId);

          return (
            <div
              key={flow.flowId}
              className={`bg-surface-2 border rounded-lg overflow-hidden transition-colors ${
                isSelected ? 'border-primary/40' : 'border-border'
              }`}
            >
              <div className="flex items-center gap-2 p-2.5">
                {/* Checkbox */}
                <button
                  onClick={() => toggleSelect(flow.flowId)}
                  className="flex-shrink-0 grid place-items-center w-8 h-8 -my-1.5 -ml-1.5 rounded text-text-muted hover:text-primary-text hover:bg-surface-3 active:bg-surface-3"
                  disabled={isGenerating}
                  title={isSelected ? 'Deselect' : 'Select'}
                >
                  {isSelected ? (
                    <CheckSquare size={14} className="text-primary-text" />
                  ) : (
                    <Square size={14} />
                  )}
                </button>

                <button
                  onClick={() => toggle(flow.flowId)}
                  className="flex-1 flex items-center gap-2 min-w-0 min-h-8 text-left"
                >
                  {isExpanded ? (
                    <ChevronDown size={14} className="text-text-muted flex-shrink-0" />
                  ) : (
                    <ChevronRight size={14} className="text-text-muted flex-shrink-0" />
                  )}
                  <GitBranch size={14} className="text-text-muted flex-shrink-0" aria-hidden="true" />
                  {/* Name on its own line; source, staleness and size beneath it. */}
                  <div className="flex-1 min-w-0">
                    <span className="block text-xs font-medium text-text-primary line-clamp-2">{flow.name}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge variant="neutral">{flow.source}</Badge>
                    {/* Set by the reconciler when a re-learn no longer produces
                        this flow's signature — the feature it covered looks
                        gone. It was recorded and never shown, so a flow that
                        had silently stopped matching the app read as current. */}
                    {flow.stale && (
                      <Badge variant="warning">
                        not seen since {flow.staleSince ? new Date(flow.staleSince).toLocaleDateString() : 're-learn'}
                      </Badge>
                    )}
                    <span className="text-2xs text-text-muted"><span className="font-mono">{flow.steps.length}</span> steps</span>
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-1">
                  {/* The row's one action, labelled; delete lives in the named menu. */}
                  <Button
                    variant="ghost"
                    size="xs"
                    icon={isThisGenerating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                    onClick={() => handleGenerate(flow.flowId)}
                    disabled={isGenerating}
                    title="Generate tests for this flow"
                  >
                    Generate
                  </Button>
                  <MenuButton
                    label={`More actions for ${flow.name}`}
                    icon={MoreHorizontal}
                    iconOnly
                    items={[
                      {
                        id: 'delete',
                        label: 'Delete flow',
                        icon: Trash2,
                        tone: 'danger',
                        onSelect: () => {
                          if (confirm(`Delete the flow "${flow.name}"? Tests generated from it are kept.`)) void handleDelete(flow.flowId);
                        },
                        disabled: isGenerating,
                      },
                    ]}
                  />
                </div>
              </div>

              {isExpanded && (
                <div className="px-3 pb-3 border-t border-border">
                  <p className="text-2xs text-text-secondary mt-2 mb-2">{flow.description}</p>
                  {flow.startUrl && (
                    <div className="mb-2 space-y-1">
                      <div className="flex items-center gap-2">
                        <p className="text-2xs text-text-muted font-mono truncate">{flow.startUrl}</p>
                        {flow.startUrlInference && (
                          <Badge variant={confidenceVariant(flow.startUrlInference.confidence)}>
                            {flow.startUrlInference.confidence}
                          </Badge>
                        )}
                        {flow.startUrlInference && (
                          <Badge variant="neutral">{flow.startUrlInference.method}</Badge>
                        )}
                      </div>
                      {flow.startUrlInference && (
                        <p className="text-2xs text-text-muted">{flow.startUrlInference.reason}</p>
                      )}
                    </div>
                  )}
                  {provenance.get(flow.flowId) && (
                    <div className="mb-2">
                      <FlowProvenancePanel flow={flow} provenance={provenance.get(flow.flowId)!} />
                    </div>
                  )}
                  <div className="space-y-1">
                    {flow.steps.map((step) => (
                      <div
                        key={step.order}
                        className="flex items-start gap-2 text-2xs text-text-muted"
                      >
                        <span className="text-primary-text font-mono w-4 flex-shrink-0">
                          {step.order}.
                        </span>
                        <span className="font-mono text-text-secondary">{step.action}</span>
                        {step.target && (
                          <span className="text-text-muted">on {step.target}</span>
                        )}
                        <span className="flex-1 text-text-muted">{step.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
        );
      })}
    </div>
  );
}

function confidenceVariant(confidence: 'high' | 'medium' | 'low'): 'success' | 'warning' | 'neutral' {
  switch (confidence) {
    case 'high':
      return 'success';
    case 'medium':
      return 'warning';
    default:
      return 'neutral';
  }
}
