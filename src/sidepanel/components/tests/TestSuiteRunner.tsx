import { Play, RotateCcw, RefreshCw, Square, ListChecks, Download } from 'lucide-react';
import { MenuButton } from '../shared/MenuButton';
import { Disclosure } from '../shared/Disclosure';
import { Button } from '../shared/Button';
import { useTestStore } from '../../stores/test-store';
import { useSettingsStore } from '../../stores/settings-store';
import { sendToBackground } from '../../../messaging/messenger';
import type { TestCase } from '../../../storage/schemas';

interface TestSuiteRunnerProps {
  testCases: TestCase[];
  isRunning: boolean;
  selectedCount: number;
  hasFailures: boolean;
  onRunAll: () => void;
  onRunSelected: () => void;
  onRunFailed: () => void;
  onRerunAll: () => void;
  onClear: () => void;
}

export function TestSuiteRunner({
  testCases,
  isRunning,
  selectedCount,
  hasFailures,
  onRunAll,
  onRunSelected,
  onRunFailed,
  onRerunAll,
  onClear,
}: TestSuiteRunnerProps) {
  const store = useTestStore();
  const allowWrites = useSettingsStore((s) => s.allowTestWrites === true);
  const setAllowWrites = useSettingsStore((s) => s.setAllowTestWrites);
  const passed = testCases.filter((tc) => tc.status === 'passed').length;
  const failed = testCases.filter((tc) => tc.status === 'failed' || tc.status === 'error').length;
  const pending = testCases.filter((tc) => tc.status === 'pending').length;
  const running = testCases.filter((tc) => tc.status === 'running').length;

  if (testCases.length === 0) return null;

  return (
    <div className="p-3 bg-surface-2 border border-border rounded-lg space-y-3">
      {/* One line of figures, not four tiles: the suite's state at a glance. */}
      <dl className="flex items-baseline justify-between gap-2 text-2xs text-text-muted">
        <div className="flex items-baseline gap-1">
          <dd className="font-mono text-xs text-text-primary">{testCases.length}</dd>
          <dt>total</dt>
        </div>
        <div className="flex items-baseline gap-1">
          <dd className={`font-mono text-xs ${passed > 0 ? 'text-success-text' : ''}`}>{passed}</dd>
          <dt>passed</dt>
        </div>
        <div className="flex items-baseline gap-1">
          <dd className={`font-mono text-xs ${failed > 0 ? 'text-error-text' : ''}`}>{failed}</dd>
          <dt>failed</dt>
        </div>
        <div className="flex items-baseline gap-1">
          <dd className="font-mono text-xs">{pending + running}</dd>
          <dt>pending</dt>
        </div>
      </dl>

      {/* Hierarchy: one primary action, the usual follow-up beside it when it
          applies, and every other run in a labelled menu. */}
      <div className="flex flex-wrap items-center gap-2">
        {isRunning ? (
          <Button
            variant="danger"
            icon={<Square size={14} />}
            onClick={() => sendToBackground({ type: 'STOP_TESTS' })}
          >
            Stop execution
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={<Play size={14} />}
            onClick={onRunAll}
            disabled={testCases.length === 0}
          >
            Run pending
          </Button>
        )}
        {hasFailures && !isRunning && (
          <Button variant="secondary" icon={<RefreshCw size={14} />} onClick={onRunFailed}>
            Rerun failed
          </Button>
        )}
        <MenuButton
          label="More runs"
          align="end"
          className="ml-auto"
          items={[
            {
              id: 'selected',
              label: selectedCount > 0 ? `Run selected (${selectedCount})` : 'Run selected',
              description: selectedCount > 0 ? 'Only the ticked tests' : 'Tick tests in the list first',
              icon: ListChecks,
              onSelect: onRunSelected,
              disabled: isRunning || selectedCount === 0,
            },
            {
              id: 'rerun-all',
              label: 'Rerun all',
              description: 'Every test, including ones that passed',
              icon: RefreshCw,
              onSelect: onRerunAll,
              disabled: isRunning || testCases.length === 0,
            },
            {
              id: 'export-plans',
              label: 'Export plans',
              description: 'For the command-line runner',
              icon: Download,
              onSelect: () => void store.exportPlans(),
              disabled: isRunning || testCases.length === 0,
            },
            {
              id: 'reset',
              label: 'Reset results',
              description: 'Mark every test as not yet run',
              icon: RotateCcw,
              tone: 'danger',
              onSelect: () => {
                if (confirm('Reset every test to not yet run?')) onClear();
              },
              disabled: isRunning,
            },
          ]}
        />
      </div>

      {/* Writes are a decision, made here where runs start. While off, a test
          that triggers a save is reported as needing review, never as passed. */}
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-[var(--warning)]"
          checked={allowWrites}
          disabled={isRunning}
          onChange={(e) => void setAllowWrites(e.target.checked)}
        />
        <span className="min-w-0">
          <span className="block text-xs text-text-primary">Allow tests to write to the app</span>
          <span className="block text-2xs text-text-muted">
            {allowWrites
              ? 'Tests can create, change and delete data. Use a test environment, not production.'
              : 'Off: saves, creates and deletes are blocked, and any test that needs one is marked “needs review”.'}
          </span>
        </span>
      </label>

      {/* Disclosure: most runs use the explored app; the override stays one
          click away and shows itself while set. */}
      <Disclosure
        summary="Run against another URL"
        hint={store.targetOrigin || undefined}
        defaultOpen={Boolean(store.targetOrigin)}
      >
        <input
          type="url"
          aria-label="Run against URL"
          className="w-full h-8 text-xs bg-surface-3 border border-border rounded px-3 text-text-primary placeholder:text-text-muted focus:border-primary font-mono"
          placeholder="https://staging.example.com"
          value={store.targetOrigin}
          onChange={(e) => store.setTargetOrigin(e.target.value)}
          disabled={isRunning}
          title="Override the explored origin; tests will run against this URL instead"
        />
      </Disclosure>
    </div>
  );
}
