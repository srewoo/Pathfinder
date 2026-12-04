import React from 'react';
import { Download, Trash2, BarChart2, FileText, FileCode2, Braces, ScanSearch, Activity, Film, ListOrdered, Shield, ArrowRight, Code2 } from 'lucide-react';
import { MenuButton } from '../shared/MenuButton';
import { TestReport } from './TestReport';
import { TestDashboard } from './TestDashboard';
import { ExecutionTimeline } from './ExecutionTimeline';
import { Button } from '../shared/Button';
import { useTestStore } from '../../stores/test-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { isTabEnabled } from '../../config/feature-flags';
import { generateHtmlReport } from '../../../utils/html-reporter';
import { toJUnitXml } from '../../../core/report/junit-export';
import { summarizeVerdicts } from '../../../core/report/result-adapter';
import {
  approximateTestability,
  toExportRun,
} from '../../../core/report/result-adapter';
import { formatTestabilityReport } from '../../../core/report/heal-ledger';
import { generateJsonReport } from '../../../utils/report-exporter';
import { SegmentedControl } from '../shared/SegmentedControl';
import { generateScreencastPlayer } from '../../../core/cdp/screencast';
import {
  buildPlaywrightExport,
  exportInputsFromResults,
} from '../../../core/export/playwright-export';

type ViewMode = 'results' | 'timeline' | 'dashboard';

export function ResultsPanel() {
  const store = useTestStore();
  const goTo = useNavigationStore((s) => s.setActiveTab);
  const [viewMode, setViewMode] = React.useState<ViewMode>('results');
  /**
   * Steps and assertions the Playwright exporter could not represent.
   *
   * Rendered rather than logged: an export that quietly drops an assertion
   * hands the user a spec file that passes for the wrong reason.
   */
  const [exportNotice, setExportNotice] = React.useState<string[]>([]);

  React.useEffect(() => {
    store.loadAll();
  }, []);

  const { results } = store;
  // One computation, shared with the exports. Counting `result.status` here is
  // what let the dashboard and this run's own JUnit export disagree, and let a
  // review-required result sit in the number a user reads as "these are fine".
  const counts = summarizeVerdicts(results);
  const { pass: passed, needsReview, fail: failed } = counts;

  const downloadBlob = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const report = generateJsonReport(results);
    downloadBlob(
      JSON.stringify(report, null, 2),
      `pathfinder-report-${Date.now()}.json`,
      'application/json'
    );
  };

  /**
   * Recordings were captured, persisted, and unwatchable — nothing ever called
   * the player.
   *
   * Downloaded rather than opened in a tab. A `blob:` URL created by an extension
   * page inherits the extension's CSP, and the player drives playback from an
   * inline `<script>`, so opening it produced only:
   *
   *   Executing inline script violates the following Content Security Policy
   *   directive 'script-src 'self' … chrome-extension://…'
   *
   * Saving it means the browser opens it from `file:`, where the page's own script
   * runs — and it matches how every other export on this toolbar behaves.
   *
   * Not embedded in the HTML report either: frames are base64 PNGs, and inlining
   * them would add megabytes to every export whether or not anyone watches.
   */

  const recorded = results.filter((r) => (r.screencastFrames?.length ?? 0) > 0);
  const handleWatchRecording = () => {
    const latest = recorded[0];
    if (!latest?.screencastFrames) return;
    downloadBlob(
      generateScreencastPlayer(latest.screencastFrames, latest.testCaseTitle),
      `pathfinder-recording-${latest.testCaseTitle.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.html`,
      'text/html'
    );
  };

  const handleExportHtml = () => {
    downloadBlob(
      generateHtmlReport(results),
      `pathfinder-report-${Date.now()}.html`,
      'text/html'
    );
  };

  const handleExportJUnit = () => {
    // §11 exporter: carries the NEEDS_REVIEW verdict, per-step heal records and
    // testability context that the previous generator dropped.
    downloadBlob(
      toJUnitXml(toExportRun(results, { testability: approximateTestability(results) })),
      `pathfinder-junit-${Date.now()}.xml`,
      'application/xml'
    );
  };

  const handleExportPlaywright = () => {
    const { source, dropped } = buildPlaywrightExport(
      exportInputsFromResults(results, store.testCases)
    );
    downloadBlob(source, `pathfinder-tests-${Date.now()}.spec.ts`, 'text/plain');
    setExportNotice(dropped);
  };

  // A whole run's evidence goes with one click, so it asks first.
  const handleClearResults = () => {
    if (confirm('Clear all test results? Screenshots and recordings go with them.')) void store.clearResults();
  };

  const handleExportTestability = () => {
    // §5: which elements lack stable identifiers is actionable output for the
    // team that owns the app, not a Pathfinder failure report.
    downloadBlob(
      formatTestabilityReport(approximateTestability(results)),
      `pathfinder-testability-${Date.now()}.txt`,
      'text/plain'
    );
  };

  if (results.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 py-12 text-center px-4">
        <BarChart2 size={32} className="text-text-muted mb-3" />
        <p className="text-xs font-medium text-text-secondary">No results yet</p>
        <p className="text-2xs text-text-muted mt-1">
          Run tests from the Tests tab to see results here
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-text-primary">Test results</h2>
        {/* Proximity: everything that produces a file sits in one labelled
            menu; the destructive action stands apart, labelled, and confirms. */}
        <div className="flex items-center gap-1.5">
          <MenuButton
            label="Export"
            icon={Download}
            items={[
              { id: 'html', label: 'HTML report', description: 'A shareable page with every step', icon: FileText, onSelect: handleExportHtml },
              { id: 'junit', label: 'JUnit XML', description: 'For CI test reporters', icon: FileCode2, onSelect: handleExportJUnit },
              { id: 'json', label: 'JSON report', description: 'Raw results for scripts', icon: Braces, onSelect: handleExportJson },
              { id: 'playwright', label: 'Playwright spec', description: 'Runnable in CI', icon: Code2, onSelect: handleExportPlaywright },
              { id: 'testability', label: 'Testability report', description: 'Elements without stable test ids', icon: ScanSearch, onSelect: handleExportTestability },
              ...(recorded.length > 0
                ? [{ id: 'recording', label: 'Screen recording', description: recorded[0].testCaseTitle, icon: Film, onSelect: handleWatchRecording }]
                : []),
            ]}
          />
          <Button
            variant="danger-quiet"
            size="xs"
            icon={<Trash2 size={14} />}
            onClick={handleClearResults}
          >
            Clear
          </Button>
        </div>
      </div>

      {/* What the Playwright export could not represent. Shown, never logged:
          a spec file missing an assertion still passes, so a silent drop is the
          one failure mode this export must not have. */}
      {exportNotice.length > 0 && (
        <div className="p-2.5 bg-warning/10 border border-warning/30 rounded-lg">
          <div className="flex items-start justify-between gap-2">
            <p className="text-2xs font-medium text-warning-text">
              {exportNotice.length} item(s) could not be exported to Playwright. Verify these in
              Pathfinder:
            </p>
            <button
              type="button"
              onClick={() => setExportNotice([])}
              className="text-2xs text-text-muted hover:text-text-primary flex-shrink-0"
            >
              Dismiss
            </button>
          </div>
          <ul className="mt-1.5 space-y-0.5">
            {exportNotice.slice(0, 8).map((reason, i) => (
              <li key={i} className="text-2xs text-text-secondary">
                • {reason}
              </li>
            ))}
            {exportNotice.length > 8 && (
              <li className="text-2xs text-text-muted">
                … and {exportNotice.length - 8} more
              </li>
            )}
          </ul>
        </div>
      )}

      {/* The run as a reading, not four stat tiles: the pass count set large in
          the measured face over its total, and what needs a person beside it.
          One surface, divided by hairlines. */}
      <section
        aria-label="Run summary"
        className="grid grid-cols-[1fr_auto] rounded-lg border border-border bg-surface-2 overflow-hidden"
      >
        <div className="px-3 py-3">
          <p className="font-mono text-[1.728rem] leading-none text-text-primary tracking-[-0.04em]">
            {passed}
            <span className="text-text-muted">/{results.length}</span>
          </p>
          <p className="text-2xs text-text-muted mt-1.5">passed, of {results.length} total</p>
        </div>
        <dl className="flex flex-col justify-center border-l border-border divide-y divide-border min-w-[8.5rem]">
          <div className="flex items-baseline justify-between gap-3 px-3 py-2">
            <dt className="text-2xs text-text-muted">Failed</dt>
            <dd className={`font-mono text-xs ${failed > 0 ? 'text-error-text' : 'text-text-muted'}`}>{failed}</dd>
          </div>
          <div
            className="flex items-baseline justify-between gap-3 px-3 py-2"
            title="Passed, but something needs a human look: healed locators, or an oracle finding the test did not check for."
          >
            <dt className="text-2xs text-text-muted">Need review</dt>
            <dd className={`font-mono text-xs ${needsReview > 0 ? 'text-warning-text' : 'text-text-muted'}`}>{needsReview}</dd>
          </div>
        </dl>
      </section>

      {/* Hand-off to the final stage — coverage/contract analysis of this run */}
      {isTabEnabled('analysis') && (
      <button
        type="button"
        onClick={() => goTo('analysis')}
        className="flex items-center justify-between gap-2 px-2.5 py-2 bg-surface-2 border border-border rounded-lg hover:border-border-light transition-colors text-left"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Shield size={14} className="text-primary-text flex-shrink-0" />
          <span className="text-xs text-text-primary truncate">Analyze API coverage, accessibility & contracts</span>
        </span>
        <span className="flex items-center gap-1 text-2xs text-text-muted flex-shrink-0">
          Analysis <ArrowRight size={14} />
        </span>
      </button>
      )}

      {/* One SegmentedControl: this was a tab strip with no role, no aria-selected
          and no keyboard navigation. */}
      <SegmentedControl
        options={[
          { id: 'results', icon: FileText, label: 'Results' },
          { id: 'timeline', icon: ListOrdered, label: 'Timeline' },
          { id: 'dashboard', icon: Activity, label: 'Trends' },
        ]}
        value={viewMode}
        onChange={setViewMode}
        stacked={false}
        label="Results view"
      />

      {/* Content based on view mode */}
      {viewMode === 'results' && <TestReport results={results} />}

      {viewMode === 'timeline' && (
        <div className="flex flex-col gap-2">
          {results.map((r) => (
            <ExecutionTimeline key={r.id} result={r} />
          ))}
        </div>
      )}

      {viewMode === 'dashboard' && <TestDashboard />}
    </div>
  );
}
