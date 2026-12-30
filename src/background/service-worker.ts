import { crawlSite } from '../core/knowledge/crawler';
import { exploreApp } from '../core/explorer/explorer-agent';
import { learnFlows } from '../core/flow/flow-learner';
import { generateTestsForFlow } from '../core/test-gen/test-generator';
import { expandAndSaveTestCase, expandImportedTests, importAndExpandTests, validateImportFile, regenerateTestCaseSteps } from '../core/test-gen/test-importer';
import { executeTest, executeAllTests } from '../core/executor/test-executor';
import { runStabilityGate } from '../core/executor/stability-gate';
import type { ExecutionServices } from '../core/executor/execution-ports';
import { describeDropped, testCaseToIR } from '../core/ir/ir-bridge';
import { serializeIR } from '../core/ir/test-ir';
import { createAiExecutionServices } from '../core/planner/ai-execution-services';
import { summarizePreflightIssues, validateExecutionPreflight } from '../core/executor/preflight';
import { getAllFlows } from '../core/flow/flow-store';
import { testCaseDB, planDB, clearAllData } from '../storage/indexed-db';
import { enforceMediaRetention } from '../storage/media-retention';
import { settingsStorage, executionPresetStorage } from '../storage/chrome-storage';
import { createAIClientFromSettings, hasAiAccess } from '../core/ai/client-from-settings';
import { queryKnowledge } from '../core/knowledge/knowledge-query';
import { listModels } from '../core/ai/model-catalog';
import { broadcastToSidebar, sendToContentScript } from '../messaging/messenger';
import { setHumanChallengeNotifier } from '../core/executor/human-challenge';
import type { BackgroundMessage } from '../messaging/messages';
import { guardBackgroundMessage } from '../messaging/message-guard';
import type { TestCase } from '../storage/schemas';
import { captureActiveTab } from '../utils/screenshot';
import { installPanelLifecycle, trackPanelTab } from './sw-panel-lifecycle';
import { createLogger } from '../utils/logger';
import { recordedActionsToSteps, inferTestTitle } from '../core/recorder/recorder';
import type { RecordedAction } from '../core/recorder/recorder';
import { parseOpenAPISpec, extractValidationRules } from '../core/openapi/openapi-parser';
import { compareScreenshots } from '../utils/visual-diff';
import { verifyAuthState } from '../core/executor/auth-manager';
import { generateHtmlReport } from '../utils/html-reporter';
import { costBreakdown, onUsageChange, resetTokenUsage, restoreTokenUsage } from '../core/ai/token-tracker';
import { formatCostReport } from '../core/ai/cost-report';
import { analyzeObservedTraffic, formatObservedContractReport } from '../core/analysis/observed-contract';
import { buildBaseline, diffAgainstBaseline, formatBaselineDiff } from '../core/analysis/api-baseline';
import { clearBaseline, loadBaseline, saveBaseline } from '../storage/api-baseline-storage';
import { toJUnitXml } from '../core/report/junit-export';
import { approximateTestability, toExportRun } from '../core/report/result-adapter';
import { buildRunTrace, formatTraceSummary, serializeTrace } from '../core/report/run-trace';
import { formatTestabilityReport } from '../core/report/heal-ledger';
import { generateJsonReport, computeTestTrends, getRunResults } from '../utils/report-exporter';
import { notifyTestComplete, notifySuiteComplete, testWebhook } from '../core/executor/webhook-notifier';
import { startScreencast, stopScreencast } from '../core/cdp/screencast';
import { analyzeHARImpact, formatHARImpactReport } from '../core/analysis/har-impact';
import { runAccessibilityAudit, formatA11yReport } from '../core/analysis/accessibility-audit';
import { validateAgainstSpec, formatContractReport } from '../core/analysis/api-contract-validator';
import type { ParsedAPISpec } from '../core/openapi/openapi-parser';
import { installPumpListener, resumeInterruptedJobs } from './job-pump';
import { installContentScriptRegistrar } from './content-script-registrar';
import { installCrawlExecutors } from './crawl-job-executor';
// Side-effect import: registers the CDP step executor with the core port
// (fix.md §2/§3). Must happen before any step runs, so it lives at top level.
import '../drivers/step-runner';
import '../drivers/cdp-cookies';
import '../drivers/cdp-safety';
import '../drivers/framework-globals-reader';

const log = createLogger('service-worker');

// ── MV3 Service Worker keepalive ─────────────────────────────────────────────
// Chrome MV3 service workers are terminated after ~30s of inactivity.
// Extension page ports (sidepanel) do NOT extend SW lifetime — only content
// script ports do. We use chrome.alarms (already in manifest permissions) to
// fire a periodic event that keeps the SW alive during long operations.
//
// NOTE (fix.md §4): keepalive is a mitigation, not a fix — Chrome can still
// evict mid-operation and the alarm only reduces the odds. Work that must
// survive eviction belongs in a durable job (see ./job-pump), which resumes from
// persisted state instead of depending on the worker staying up. The legacy
// in-memory orchestrators below are the remaining users of keepalive; each one
// migrated to a job is one less thing eviction can lose.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sw-keepalive') {
    log.debug('SW keepalive ping');
  }
});

// Token counters survive worker eviction. Chrome kills the worker after ~30s idle,
// and without this the reported session cost silently resets to zero mid-run — and
// the budget guard forgets everything already spent.
const COST_KEY = 'pathfinder.cost.session';
void (async () => {
  try {
    const stored = await chrome.storage.local.get(COST_KEY);
    const saved = stored[COST_KEY] as { usage?: Record<string, number>; model?: string } | undefined;
    if (saved?.usage) restoreTokenUsage(saved.usage, saved.model);
  } catch { /* first run */ }
})();
onUsageChange((usage) => {
  void chrome.storage.local.set({ [COST_KEY]: { usage, model: costBreakdown().model, savedAt: Date.now() } });
});

// Durable job pump. Registered at top level so a restarted worker re-attaches it
// before any alarm can fire — alarms survive eviction, listener registrations do
// not.
installPumpListener();
// Same reason: permission listeners must be attached on every worker start.
installContentScriptRegistrar();
// Executors must be registered on EVERY worker start, before any alarm fires —
// a restarted worker with no executor would fail a perfectly resumable job.
installCrawlExecutors();
void resumeInterruptedJobs().catch((err) =>
  log.warn('Could not check for interrupted jobs at startup', err)
);

function startSWKeepalive(): void {
  // periodInMinutes: 0.5 = every 30 seconds — well within Chrome's 30s idle timeout
  chrome.alarms.create('sw-keepalive', { periodInMinutes: 0.5 });
}

function stopSWKeepalive(): void {
  chrome.alarms.clear('sw-keepalive');
}

let crawlController: AbortController | null = null;
let exploreController: AbortController | null = null;
let testController: AbortController | null = null;
let isRecording = false;
let recordingTabId: number | undefined;

/** Stored OpenAPI spec context for enriching test planning. Exported for planner access. */
export let apiSpecContext: string | undefined;
export let apiValidationRules: string | undefined;
/** Full parsed spec object for contract validation. */
let parsedApiSpec: ParsedAPISpec | undefined;



// Panel placement and teardown. Registered here, at module scope, because MV3
// listener registrations do not survive worker eviction.
installPanelLifecycle();

// A run that meets a CAPTCHA or second factor waits for a person; the panel is
// told so it can say what is needed and where.
setHumanChallengeNotifier((tabId, state) => {
  if (state.waiting) {
    // Bring the tab forward: the person has to act on it, and a background tab
    // gives them no sign that anything is waiting.
    chrome.tabs
      .update(tabId, { active: true })
      .then((tab) => (tab?.windowId !== undefined ? chrome.windows.update(tab.windowId, { focused: true }) : undefined))
      .catch(() => undefined);
  }
  broadcastToSidebar(
    state.waiting
      ? { type: 'HUMAN_ACTION_REQUIRED', payload: { tabId, kind: state.challenge.kind, reason: state.challenge.reason } }
      : { type: 'HUMAN_ACTION_DONE', payload: { tabId, resolved: state.resolved } }
  );
});

chrome.runtime.onMessage.addListener(
  (raw: unknown, sender, sendResponse) => {
    const guarded = guardBackgroundMessage(raw, sender, chrome.runtime.id);
    if (!guarded.ok) {
      // Logged with the sender's origin only — never the payload, which may
      // carry keys, cookies or page content.
      log.warn(guarded.error, { senderUrl: sender.url ? new URL(sender.url).origin : undefined, tab: sender.tab?.id });
      sendResponse({ success: false, error: guarded.error });
      return false;
    }
    handleMessage(guarded.message, sender)
      .then(sendResponse)
      .catch((err) => {
        const error = err instanceof Error ? err.message : String(err);
        log.error('Message handler error', err);
        sendResponse({ success: false, error });
      });
    return true;
  }
);


/**
 * Scope for an analysis report — what it describes, and which request asked.
 *
 * Derived in the background rather than trusted from the panel: the origin the
 * analysis actually ran against is known here, and a panel that has since
 * switched apps would supply the wrong one.
 */
async function analysisScope(
  requestId: string | undefined,
  runId?: string
): Promise<import('../messaging/messages').AnalysisScope> {
  let origin: string | undefined;
  let pageUrl: string | undefined;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      pageUrl = tab.url;
      origin = new URL(tab.url).origin;
    }
  } catch {
    // A missing tab is not a reason to withhold the report; the scope is then
    // simply less specific, which the panel states rather than hides.
  }
  return { origin, pageUrl, runId, requestId };
}

/**
 * Trim stored screenshots and recordings to the configured cap after a run.
 * Fire-and-forget by design: housekeeping must never fail or delay a run.
 */
async function applyMediaRetention(): Promise<void> {
  const settings = await settingsStorage.get().catch(() => undefined);
  await enforceMediaRetention(settings?.mediaRetentionMb ?? 200);
}

async function handleMessage(
  message: BackgroundMessage,
  _sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (message.type) {
    case 'OPEN_SIDE_PANEL': {
      // sidePanel.open() requires a direct user gesture — it cannot be called from
      // a message handler. We just ensure the panel is enabled for the active tab;
      // the user can open it via the extension icon.
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id && tab.windowId) {
        await chrome.sidePanel.setOptions({ tabId: tab.id, enabled: true, path: 'src/sidepanel/index.html' });
        trackPanelTab(tab.windowId, tab.id);
      }
      return { success: true };
    }

    case 'START_CRAWL': {
      if (crawlController) return { success: false, error: 'Crawl already in progress' };

      const settings = await settingsStorage.get();
      // API key is required when using API embeddings or image descriptions.
      if (!hasAiAccess(settings) && (!settings.useLocalEmbeddings || settings.describeImages)) {
        const reason = settings.describeImages
          ? 'Image description requires an API key.'
          : 'Enable Local Embeddings in Settings to crawl without an API key.';
        return { success: false, error: `API key not configured. ${reason}` };
      }

      crawlController = new AbortController();
      const crawlSignal = crawlController.signal;
      startSWKeepalive();

      const aiClient = createAIClientFromSettings(settings);

      // JS rendering: the crawler has always supported a tab-rendered path, but
      // nothing exposed it — so SPA documentation sites crawled as empty shells.
      // A dedicated background tab is created when requested.
      //
      // It also restores authenticated crawling. A real tab carries the user's own
      // session, so credential-gated docs work WITHOUT writing to the cookie jar —
      // which is what fix.md §7.3 removed. Better than the original mechanism, not
      // a workaround for it.
      const renderJavaScript = message.payload.renderJavaScript ?? false;
      let renderTabId: number | undefined;
      if (renderJavaScript) {
        try {
          const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
          renderTabId = tab.id;
          log.info(`JS rendering enabled — crawling via background tab ${renderTabId}`);
        } catch (err) {
          log.warn('Could not create a render tab — falling back to static fetch', err);
        }
      }

      crawlSite(message.payload.url, aiClient, {
        maxDepth: 3,
        maxPages: settings.maxCrawlPages,
        skipEmbedRateLimit: settings.useLocalEmbeddings,
        describeImages: settings.describeImages,
        renderJavaScript: renderJavaScript && renderTabId !== undefined,
        tabId: renderTabId,
        signal: crawlSignal,
        onProgress: (progress) => {
          broadcastToSidebar({ type: 'CRAWL_PROGRESS', payload: progress });
        },
      })
        .then((result) => {
          if (crawlSignal.aborted) {
            broadcastToSidebar({ type: 'CRAWL_STOPPED' });
          } else {
            broadcastToSidebar({
              type: 'CRAWL_COMPLETE',
              payload: { docCount: result.docCount, vectorCount: result.vectorCount, skippedCount: result.skippedCount },
            });
          }
        })
        .finally(() => {
          // The render tab must go whichever way the crawl ended, or a background
          // tab leaks on every crawl (CLAUDE.md §11.1).
          if (renderTabId !== undefined) {
            chrome.tabs.remove(renderTabId).catch(() => undefined);
          }
        })
        .catch((err) => {
          if (crawlSignal.aborted) {
            broadcastToSidebar({ type: 'CRAWL_STOPPED' });
          } else {
            broadcastToSidebar({ type: 'CRAWL_ERROR', payload: { error: String(err) } });
          }
        })
        .finally(() => { crawlController = null; stopSWKeepalive(); });

      return { success: true };
    }

    case 'STOP_CRAWL': {
      crawlController?.abort();
      crawlController = null;
      broadcastToSidebar({ type: 'CRAWL_STOPPED' });
      return { success: true };
    }

    case 'QUERY_KNOWLEDGE': {
      const settings = await settingsStorage.get();
      // Local embeddings need no key; API embeddings do. Saying which is the
      // difference between an actionable message and a dead panel.
      if (!hasAiAccess(settings) && !settings.useLocalEmbeddings) {
        return {
          success: false,
          error:
            'Add an API key in Settings, or enable Local Embeddings, to query the knowledge base.',
        };
      }
      const queryClient = createAIClientFromSettings(settings);
      const result = await queryKnowledge(message.payload.query, queryClient, {
        topK: message.payload.topK,
        filterUrl: message.payload.filterUrl,
      });
      return { success: true, result };
    }

    case 'START_EXPLORATION': {
      if (exploreController) return { success: false, error: 'Exploration already running' };

      exploreController = new AbortController();
      const exploreSignal = exploreController.signal;
      startSWKeepalive();

      const exploreSettings = await settingsStorage.get();
      const exploreAiClient = hasAiAccess(exploreSettings) ? createAIClientFromSettings(exploreSettings) : undefined;

      // Two scoping modes (mutually exclusive in the UI):
      //  · strict  — scan ONLY the current page (depth 0, 1 page, no link following)
      //  · startHere ("Start from this page") — start at current tab, crawl to depth
      const singlePageStrict = message.payload.singlePageStrict === true;
      const startHere = message.payload.singlePageOnly === true;
      let singlePageStartUrl: string | undefined;
      if (singlePageStrict || startHere) {
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!activeTab?.url) {
          exploreController = null;
          stopSWKeepalive();
          return { success: false, error: 'No active tab URL — open the page you want to explore first.' };
        }
        singlePageStartUrl = activeTab.url;
      }

      exploreApp({
        maxDepth: singlePageStrict ? 0 : (message.payload.depth ?? exploreSettings.maxExplorationDepth),
        maxPages: singlePageStrict ? 1 : exploreSettings.maxCrawlPages,
        startUrl: singlePageStartUrl,
        reexplorePage: singlePageStrict,
        // When the user anchored on a page, exhaustively cover EVERY element on
        // it (tabs, panels, buttons, revealed dropdown items).
        exhaustiveStartPage: singlePageStrict || startHere,
        agentMode: exploreSettings.agentMode ?? true,
        aiClient: exploreAiClient,
        includeDangerous: message.payload.includeDangerous === true,
        submitForms: message.payload.submitForms === true,
        // Fresh re-scan: re-visit existing pages + prune unreachable ones.
        // Not applicable to strict single-page (only 1 page is touched).
        fresh: message.payload.freshRescan === true && !singlePageStrict,
        signal: exploreSignal,
        onProgress: (progress) => {
          broadcastToSidebar({ type: 'EXPLORATION_PROGRESS', payload: progress });
        },
      })
        .then((result) => {
          if (exploreSignal.aborted) {
            broadcastToSidebar({ type: 'EXPLORATION_STOPPED' });
          } else {
            broadcastToSidebar({ type: 'EXPLORATION_COMPLETE', payload: { coverage: result.coverage } });
            // Broadcast a11y results if any were collected during exploration
            if (result.a11yResults.length > 0) {
              const totalIssues = result.a11yResults.reduce((sum: number, r: { summary: { total: number } }) => sum + r.summary.total, 0);
              const totalCritical = result.a11yResults.reduce((sum: number, r: { summary: { critical: number } }) => sum + r.summary.critical, 0);
              const totalSerious = result.a11yResults.reduce((sum: number, r: { summary: { serious: number } }) => sum + r.summary.serious, 0);
              broadcastToSidebar({
                type: 'A11Y_AUDIT_COMPLETE',
                payload: {
                  totalIssues,
                  critical: totalCritical,
                  serious: totalSerious,
                  report: formatA11yReport(result.a11yResults),
                },
              });
            }
          }
        })
        .catch((err) => {
          if (exploreSignal.aborted) {
            broadcastToSidebar({ type: 'EXPLORATION_STOPPED' });
          } else {
            broadcastToSidebar({ type: 'EXPLORATION_ERROR', payload: { error: String(err) } });
          }
        })
        .finally(() => { exploreController = null; stopSWKeepalive(); });

      return { success: true };
    }

    case 'STOP_EXPLORATION': {
      exploreController?.abort();
      exploreController = null;
      broadcastToSidebar({ type: 'EXPLORATION_STOPPED' });
      return { success: true };
    }

    case 'STOP_TESTS': {
      testController?.abort();
      testController = null;
      broadcastToSidebar({ type: 'TESTS_STOPPED' });
      return { success: true };
    }

    case 'REEXPLORE_PAGE': {
      if (exploreController) return { success: false, error: 'Exploration already running' };

      exploreController = new AbortController();
      const reexploreSignal = exploreController.signal;
      startSWKeepalive();

      const targetUrl = message.payload.url;

      exploreApp({
        // Re-scan ONLY this page (maxDepth 0 / maxPages 1) — the reload icon
        // refreshes a single node in place. Re-walking neighbors (the old
        // maxDepth 2) re-added them under inconsistent URL keys, creating
        // duplicate graph entries.
        maxDepth: 0,
        maxPages: 1,
        startUrl: targetUrl,
        reexplorePage: true,
        signal: reexploreSignal,
        onProgress: (progress) => {
          broadcastToSidebar({ type: 'EXPLORATION_PROGRESS', payload: progress });
        },
      })
        .then(() => {
          if (reexploreSignal.aborted) {
            broadcastToSidebar({ type: 'EXPLORATION_STOPPED' });
          } else {
            broadcastToSidebar({ type: 'REEXPLORE_COMPLETE', payload: { url: targetUrl } });
          }
        })
        .catch((err) => {
          if (reexploreSignal.aborted) {
            broadcastToSidebar({ type: 'EXPLORATION_STOPPED' });
          } else {
            broadcastToSidebar({ type: 'REEXPLORE_ERROR', payload: { url: targetUrl, error: String(err) } });
          }
        })
        .finally(() => { exploreController = null; stopSWKeepalive(); });

      return { success: true };
    }

    case 'LEARN_FLOWS': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const aiClient = createAIClientFromSettings(settings);

      try {
        const flows = await learnFlows(aiClient);
        broadcastToSidebar({ type: 'FLOWS_LEARNED', payload: { count: flows.length } });
        return { success: true, count: flows.length };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'GENERATE_TESTS': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const aiClient = createAIClientFromSettings(settings);

      const flows = await getAllFlows();
      const flow = flows.find((f) => f.flowId === message.payload.flowId);
      if (!flow) return { success: false, error: 'Flow not found' };

      try {
        const tests = await generateTestsForFlow(flow, aiClient, {
          personalityId: settings.testPersonality,
          customPersonalityPrompt: settings.customPersonalityPrompt,
        });
        broadcastToSidebar({
          type: 'TESTS_GENERATED',
          payload: { count: tests.length, flowId: flow.flowId },
        });
        return { success: true, count: tests.length };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'RUN_TEST': {
      if (testController) return { success: false, error: 'Tests already running' };

      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) {
        return { success: false, error: 'API key not configured' };
      }

      const testCase = await testCaseDB.get(message.payload.testCaseId);
      if (!testCase) {
        return { success: false, error: 'Test case not found' };
      }

      const preflight = await validateExecutionPreflight([testCase]);
      if (!preflight.ok) {
        return {
          success: false,
          error: summarizePreflightIssues(preflight.blockers).join(' '),
          warnings: summarizePreflightIssues(preflight.warnings),
        };
      }

      const tabId = preflight.activeTabId;
      if (!tabId) {
        return { success: false, error: 'No active tab found' };
      }

      testController = new AbortController();
      const testSignal = testController.signal;

      const aiClient = createAIClientFromSettings(settings);

      broadcastToSidebar({ type: 'TEST_STARTED', payload: { testCaseId: testCase.id } });

      // Start screencast recording for this test
      startScreencast(tabId).catch(() => {});

      executeTest(testCase, createAiExecutionServices(aiClient, {
        aiAssertions: true,
        indexedElementSelection: settings.indexedElementSelection === true,
      }), tabId, {
        planningMode: settings.planningMode ?? 'auto',
        allowMutations: settings.allowTestWrites === true,
        signal: testSignal,
        targetOrigin: message.payload.targetOrigin,
        onStepResult: (testCaseId, stepOrder, result) => {
          broadcastToSidebar({
            type: 'TEST_STEP_RESULT',
            payload: {
              testCaseId,
              stepOrder,
              status: result.status,
              action: result.step.action,
              description: result.step.description,
              error: result.error,
            },
          });
        },
        onTestComplete: async (result) => {
          // Stop screencast and attach frames to result
          const frames = await stopScreencast(tabId).catch(() => []);
          // Typed field, not an `as any` cast — the player reads this, and an
          // untyped field is how it stayed unread for so long.
          if (frames.length > 0) {
            result.screencastFrames = frames;
          }
          broadcastToSidebar({
            type: 'TEST_COMPLETE',
            payload: { testCaseId: testCase.id, status: result.status },
          });
          notifyTestComplete(result).catch(() => {});
        },
      })
        .finally(() => {
          testController = null;
          void applyMediaRetention();
          stopScreencast(tabId).catch(() => {});
        });

      return { success: true, warnings: summarizePreflightIssues(preflight.warnings) };
    }

    /**
     * Run one test several times back to back and report whether it agrees
     * with itself.
     *
     * Awaited rather than fire-and-forget, unlike RUN_TEST: the caller needs
     * the verdict to decide whether to quarantine, and a gate is bounded by
     * construction (a few runs) so there is nothing to stream.
     */
    case 'LIST_MODELS': {
      // Runs here rather than in the side panel so the provider call goes out
      // from the same context (and under the same host grant) as every other
      // AI request. The key is used for this one request and not retained.
      const catalog = await listModels(
        message.payload.provider,
        message.payload.apiKey,
        fetch,
        message.payload.baseUrl
      );
      if (!catalog.ok) return { success: false, error: catalog.error };
      return { success: true, models: catalog.models };
    }

    case 'CHECK_STABILITY': {
      if (testController) return { success: false, error: 'Tests already running' };

      const prepared = await prepareSingleTestRun(message.payload.testCaseId);
      if ('error' in prepared) return prepared;
      const { testCase, tabId, services, warnings } = prepared;

      testController = new AbortController();
      const gateSignal = testController.signal;
      const gateAllowsWrites = (await settingsStorage.get()).allowTestWrites === true;

      try {
        const report = await runStabilityGate({
          testCase,
          attempts: message.payload.attempts,
          signal: gateSignal,
          run: async () =>
            executeTest(testCase, services, tabId, {
              allowMutations: gateAllowsWrites,
              signal: gateSignal,
              targetOrigin: message.payload.targetOrigin,
            }),
        });

        log.info(`Stability gate for "${testCase.title}": ${report.summary}`);
        return {
          success: true,
          verdict: report.verdict,
          summary: report.summary,
          quarantine: report.quarantine,
          warnings,
        };
      } finally {
        testController = null;
        void applyMediaRetention();
      }
    }

    /**
     * Re-run a test from a given step, for debugging a long scenario without
     * replaying its whole prefix.
     */
    case 'RESUME_TEST': {
      if (testController) return { success: false, error: 'Tests already running' };

      const prepared = await prepareSingleTestRun(message.payload.testCaseId);
      if ('error' in prepared) return prepared;
      const { testCase, tabId, services, warnings } = prepared;

      testController = new AbortController();
      const resumeSignal = testController.signal;

      broadcastToSidebar({ type: 'TEST_STARTED', payload: { testCaseId: testCase.id } });

      executeTest(testCase, services, tabId, {
        allowMutations: (await settingsStorage.get()).allowTestWrites === true,
        startFromStep: message.payload.startFromStep,
        signal: resumeSignal,
        targetOrigin: message.payload.targetOrigin,
        onStepResult: (testCaseId, stepOrder, result) => {
          broadcastToSidebar({
            type: 'TEST_STEP_RESULT',
            payload: {
              testCaseId,
              stepOrder,
              status: result.status,
              action: result.step.action,
              description: result.step.description,
              error: result.error,
            },
          });
        },
        onTestComplete: (result) => {
          broadcastToSidebar({
            type: 'TEST_COMPLETE',
            payload: { testCaseId: testCase.id, status: result.status },
          });
        },
      }).finally(() => {
        testController = null;
        void applyMediaRetention();
      });

      return { success: true, warnings };
    }

    case 'RUN_SELECTED_TESTS': {
      if (testController) return { success: false, error: 'Tests already running' };

      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) {
        return { success: false, error: 'API key not configured' };
      }

      if (message.payload.testCaseIds.length === 0) {
        return { success: false, error: 'No test cases selected' };
      }

      const selectedTests = await getSelectedTests(message.payload.testCaseIds);
      if (selectedTests.length === 0) {
        return { success: false, error: 'No matching test cases found' };
      }

      const preflight = await validateExecutionPreflight(selectedTests);
      if (!preflight.ok) {
        return {
          success: false,
          error: summarizePreflightIssues(preflight.blockers).join(' '),
          warnings: summarizePreflightIssues(preflight.warnings),
        };
      }

      testController = new AbortController();
      const selectedTestSignal = testController.signal;

      const aiClient = createAIClientFromSettings(settings);

      const concurrency = message.payload.concurrency ?? settings.testConcurrency ?? 1;

      executeAllTests(createAiExecutionServices(aiClient, {
        aiAssertions: true,
        indexedElementSelection: settings.indexedElementSelection === true,
      }), {
        concurrency,
        planningMode: settings.planningMode ?? 'auto',
        allowMutations: settings.allowTestWrites === true,
        testCaseIds: message.payload.testCaseIds,
        signal: selectedTestSignal,
        targetOrigin: message.payload.targetOrigin,
        onTestStart: (tc) => {
          broadcastToSidebar({ type: 'TEST_STARTED', payload: { testCaseId: tc.id } });
        },
        onStepResult: (testCaseId, stepOrder, result) => {
          broadcastToSidebar({
            type: 'TEST_STEP_RESULT',
            payload: {
              testCaseId,
              stepOrder,
              status: result.status,
              action: result.step.action,
              description: result.step.description,
              error: result.error,
            },
          });
        },
        onTestComplete: (result) => {
          broadcastToSidebar({
            type: 'TEST_COMPLETE',
            payload: { testCaseId: result.testCaseId, status: result.status },
          });
          notifyTestComplete(result).catch(() => {});
        },
      })
        .then((results) => {
          const passed = results.filter((r) => r.status === 'passed').length;
          const failed = results.filter((r) => r.status !== 'passed').length;
          broadcastToSidebar({
            type: 'ALL_TESTS_COMPLETE',
            payload: { passed, failed, total: results.length },
          });
          notifySuiteComplete(results, results[0]?.runId ?? 'unknown').catch(() => {});
      })
        .finally(() => {
          testController = null;
          void applyMediaRetention();
        });

      return { success: true, warnings: summarizePreflightIssues(preflight.warnings) };
    }

    case 'RUN_ALL_TESTS': {
      if (testController) return { success: false, error: 'Tests already running' };

      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) {
        return { success: false, error: 'API key not configured' };
      }

      const rerunAll = message.payload?.rerunAll ?? false;
      const targetTests = await getRunnableTests(rerunAll);
      const preflightWarnings: string[] = [];
      if (targetTests.length > 0) {
        const preflight = await validateExecutionPreflight(targetTests);
        if (!preflight.ok) {
          return {
            success: false,
            error: summarizePreflightIssues(preflight.blockers).join(' '),
            warnings: summarizePreflightIssues(preflight.warnings),
          };
        }

        preflightWarnings.push(...summarizePreflightIssues(preflight.warnings));
      }

      testController = new AbortController();
      const allTestSignal = testController.signal;

      const aiClient = createAIClientFromSettings(settings);

      const concurrency = message.payload?.concurrency ?? settings.testConcurrency ?? 1;

      executeAllTests(createAiExecutionServices(aiClient, {
        indexedElementSelection: settings.indexedElementSelection === true,
      }), {
        rerunAll,
        concurrency,
        allowMutations: settings.allowTestWrites === true,
        signal: allTestSignal,
        targetOrigin: message.payload?.targetOrigin,
        onTestStart: (tc) => {
          broadcastToSidebar({ type: 'TEST_STARTED', payload: { testCaseId: tc.id } });
        },
        onStepResult: (testCaseId, stepOrder, result) => {
          broadcastToSidebar({
            type: 'TEST_STEP_RESULT',
            payload: {
              testCaseId,
              stepOrder,
              status: result.status,
              action: result.step.action,
              description: result.step.description,
              error: result.error,
            },
          });
        },
        onTestComplete: (result) => {
          broadcastToSidebar({
            type: 'TEST_COMPLETE',
            payload: { testCaseId: result.testCaseId, status: result.status },
          });
          notifyTestComplete(result).catch(() => {});
        },
      })
        .then(async (results) => {
          const passed = results.filter((r) => r.status === 'passed').length;
          const failed = results.filter((r) => r.status !== 'passed').length;
          broadcastToSidebar({
            type: 'ALL_TESTS_COMPLETE',
            payload: { passed, failed, total: results.length },
          });
          notifySuiteComplete(results, results[0]?.runId ?? 'unknown').catch(() => {});
          // Auto-run HAR impact analysis after suite completes
          try {
            // The loaded spec, when there is one, is the honest denominator: it
            // can show an endpoint that exists and was never called, which
            // observed traffic structurally cannot.
            const harReport = await analyzeHARImpact(results, undefined, parsedApiSpec ?? undefined);
            broadcastToSidebar({
              type: 'HAR_IMPACT_COMPLETE',
              payload: {
                // Auto-run: nobody asked, so there is no requestId to echo.
                scope: await analysisScope(undefined, results[0]?.runId),
                coveragePercent: harReport.summary.exercisedPercent,
                verifiedPercent: harReport.summary.verifiedPercent,
                totalEndpoints: harReport.summary.totalEndpoints,
                verified: harReport.summary.verified,
                exercised: harReport.summary.exercised,
                gaps: harReport.summary.observedOnly,
                inventorySource: harReport.summary.inventorySource,
                report: formatHARImpactReport(harReport),
              },
            });
            // Auto-run contract validation if spec is loaded
            if (parsedApiSpec) {
              const allHar = results.flatMap((r) => r.harEntries ?? []);
              if (allHar.length > 0) {
                const contractReport = validateAgainstSpec(allHar, parsedApiSpec);
                broadcastToSidebar({
                  type: 'CONTRACT_VALIDATION_COMPLETE',
                  payload: {
                    scope: await analysisScope(undefined, results[0]?.runId),
                    violations: contractReport.violations.length,
                    errors: contractReport.summary.errors,
                    warnings: contractReport.summary.warnings,
                    report: formatContractReport(contractReport),
                  },
                });
              }
            }
          } catch { /* non-fatal — analysis failure shouldn't block test completion */ }
      })
        .finally(() => {
          testController = null;
          void applyMediaRetention();
        });

      return { success: true, warnings: preflightWarnings };
    }

    case 'EXPAND_TEST_CASE': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const aiClient = createAIClientFromSettings(settings);

      try {
        const testCase = await expandAndSaveTestCase(message.payload, aiClient);
        broadcastToSidebar({ type: 'EXPAND_COMPLETE', payload: { testCaseId: testCase.id } });
        return { success: true, testCaseId: testCase.id };
      } catch (err) {
        const error = String(err);
        broadcastToSidebar({ type: 'EXPAND_ERROR', payload: { error } });
        return { success: false, error };
      }
    }

    case 'REGENERATE_TEST_CASE': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const aiClient = createAIClientFromSettings(settings);

      try {
        const testCase = await regenerateTestCaseSteps(message.payload.testCaseId, message.payload.additionalContext, aiClient);
        broadcastToSidebar({ type: 'REGENERATE_COMPLETE', payload: { testCaseId: testCase.id } });
        return { success: true, testCaseId: testCase.id };
      } catch (err) {
        const error = String(err);
        broadcastToSidebar({ type: 'REGENERATE_ERROR', payload: { error } });
        return { success: false, error };
      }
    }

    case 'PREVIEW_TESTS': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const validation = validateImportFile({ tests: message.payload.tests });
      if (!validation.valid) return { success: false, error: validation.error };

      const aiClient = createAIClientFromSettings(settings);

      try {
        const tests = await expandImportedTests(validation.file.tests, aiClient);
        return { success: true, tests };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'IMPORT_TESTS': {
      const settings = await settingsStorage.get();
      if (!hasAiAccess(settings)) return { success: false, error: 'API key not configured' };

      const validation = validateImportFile({ tests: message.payload.tests });
      if (!validation.valid) return { success: false, error: validation.error };

      const aiClient = createAIClientFromSettings(settings);

      try {
        const imported = await importAndExpandTests(validation.file.tests, aiClient, (progress) => {
          broadcastToSidebar({ type: 'IMPORT_PROGRESS', payload: progress });
        });

        broadcastToSidebar({ type: 'IMPORT_COMPLETE', payload: { count: imported.length } });
        return { success: true, importedIds: imported.map((testCase) => testCase.id) };
      } catch (err) {
        const error = String(err);
        broadcastToSidebar({ type: 'IMPORT_ERROR', payload: { error } });
        return { success: false, error };
      }
    }

    case 'EXPORT_TEST_IR': {
      // §6: the IR is the reviewable artifact — committable, diffable, and
      // re-importable. Converting on export makes it available before generation
      // has fully migrated to emitting IR directly.
      try {
        const cases = await testCaseDB.getAll();
        const wanted = message.payload?.testCaseIds?.length
          ? cases.filter((c) => message.payload!.testCaseIds!.includes(c.id))
          : cases;

        const irs: unknown[] = [];
        const rejected: Array<{ id: string; title: string; errors: string[] }> = [];
        const lossy: Array<{ id: string; dropped: string }> = [];

        for (const tc of wanted) {
          const plan = await planDB.getByTestCaseId(tc.id);
          // `tc.steps` is natural-language prose, not executable steps — the
          // runnable form is the cached plan, or `preplan` for grounded tests.
          const planSteps = plan?.steps ?? tc.preplan ?? [];
          if (planSteps.length === 0) continue;

          const { ir, errors, dropped } = testCaseToIR(tc, planSteps);
          if (!ir) {
            // Never silently omit: a test missing from the export looks like a
            // test that does not exist.
            rejected.push({ id: tc.id, title: tc.title, errors });
            continue;
          }
          if (dropped.length > 0) lossy.push({ id: tc.id, dropped: describeDropped(dropped) });
          irs.push(JSON.parse(serializeIR(ir)));
        }

        return {
          success: true,
          ir: JSON.stringify({ schema: 'pathfinder.ir/1', tests: irs }, null, 2),
          exported: irs.length,
          rejected,
          lossy,
        };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'EXPORT_PLANS': {
      const testCases = await testCaseDB.getAll();
      const allPlans = await planDB.getAll();

      const plansMap: Record<string, unknown[]> = {};
      for (const plan of allPlans) {
        plansMap[plan.testCaseId] = plan.steps;
      }

      return {
        success: true,
        data: {
          version: '1',
          exportedAt: new Date().toISOString(),
          testCases,
          plans: plansMap,
        },
      };
    }

    case 'TAKE_SCREENSHOT': {
      const screenshot = await captureActiveTab();
      return { success: true, screenshot };
    }

    case 'CLEAR_ALL_DATA': {
      await clearAllData();
      return { success: true };
    }

    // ── Record-and-Replay ───────────────────────────────────────────────
    case 'START_RECORDING': {
      if (isRecording) return { success: false, error: 'Already recording' };

      const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) return { success: false, error: 'No active tab' };

      try {
        await sendToContentScript(activeTab.id, { type: 'START_RECORDING' });
        isRecording = true;
        recordingTabId = activeTab.id;
        broadcastToSidebar({ type: 'RECORDING_STARTED' });
        return { success: true };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'STOP_RECORDING': {
      if (!isRecording || !recordingTabId) return { success: false, error: 'Not recording' };

      try {
        const response = await sendToContentScript<{ success: boolean; actions: RecordedAction[] }>(
          recordingTabId,
          { type: 'STOP_RECORDING' }
        );

        isRecording = false;
        const actions = response?.actions ?? [];
        const steps = recordedActionsToSteps(actions);
        const title = inferTestTitle(actions);

        broadcastToSidebar({
          type: 'RECORDING_STOPPED',
          payload: { actionCount: actions.length },
        });

        recordingTabId = undefined;
        return { success: true, actions, steps, title };
      } catch (err) {
        isRecording = false;
        recordingTabId = undefined;
        return { success: false, error: String(err) };
      }
    }

    case 'GET_RECORDED_ACTIONS': {
      if (!isRecording || !recordingTabId) return { success: false, error: 'Not recording', actions: [] };

      try {
        const response = await sendToContentScript<{ success: boolean; actions: RecordedAction[] }>(
          recordingTabId,
          { type: 'GET_RECORDED_ACTIONS' }
        );
        return { success: true, actions: response?.actions ?? [] };
      } catch {
        return { success: true, actions: [] };
      }
    }

    // ── OpenAPI Spec Parsing ────────────────────────────────────────────
    case 'PARSE_OPENAPI_SPEC': {
      try {
        const spec = parseOpenAPISpec(message.payload.specJson);
        apiSpecContext = spec.summary;
        apiValidationRules = extractValidationRules(spec);
        parsedApiSpec = spec;

        return {
          success: true,
          title: spec.title,
          version: spec.version,
          endpointCount: spec.endpoints.length,
          summary: spec.summary.slice(0, 500),
        };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Visual Screenshot Comparison ────────────────────────────────────
    case 'COMPARE_SCREENSHOTS': {
      try {
        const result = await compareScreenshots(
          message.payload.baseline,
          message.payload.current,
          { threshold: message.payload.threshold }
        );
        return { success: true, ...result };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Auth Session Management ──────────────────────────────────────────
    case 'CAPTURE_AUTH_COOKIES': {
      // Removed in fix.md §7.3 — Pathfinder no longer reads the browser's cookie
      // jar. Returns an actionable error rather than 'success: true' with zero
      // cookies, which would look like a working capture that authenticates
      // nothing.
      return {
        success: false,
        error:
          'Capturing your browser session was removed for safety. Configure login ' +
          "steps on the preset instead — Pathfinder will log in itself rather than " +
          'reusing your session.',
      };
    }

    case 'VERIFY_AUTH': {
      try {
        const preset = await executionPresetStorage.getById(message.payload.presetId);
        if (!preset) return { success: false, error: 'Preset not found' };

        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id) return { success: false, error: 'No active tab' };

        const status = await verifyAuthState(tab.id, preset);
        return { success: true, authStatus: status };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Report Export ────────────────────────────────────────────────────
    case 'EXPORT_HTML_REPORT': {
      try {
        const results = await getRunResults(message.payload.runId);
        if (results.length === 0) return { success: false, error: 'No results found' };
        const html = generateHtmlReport(results);
        return { success: true, html };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'EXPORT_JUNIT_XML': {
      try {
        const results = await getRunResults(message.payload.runId);
        if (results.length === 0) return { success: false, error: 'No results found' };
        // Uses the §11 exporter: adds the NEEDS_REVIEW verdict, per-step heal
        // records, and testability context that the previous generator dropped.
        const xml = toJUnitXml(
          toExportRun(results, {
            runId: message.payload.runId ?? 'run',
            testability: approximateTestability(results),
          })
        );
        return { success: true, xml };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'EXPORT_RUN_TRACE': {
      // §11 trace bundle: results + heals + testability + network, in one
      // artifact, so a failure can be diagnosed after the fact.
      try {
        const results = await getRunResults(message.payload.runId);
        if (results.length === 0) return { success: false, error: 'No results found' };
        const testability = approximateTestability(results);
        const run = toExportRun(results, { runId: message.payload.runId ?? 'run', testability });
        const trace = buildRunTrace({
          runId: message.payload.runId ?? 'run',
          createdAt: new Date().toISOString(),
          run,
          heals: [],
          mutationSummary: {
            mutationsPermitted: 0,
            requestsRefused: 0,
            refusedByOrigin: 0,
            refusedByMethod: 0,
            changedEndpoints: [],
          },
          mutationEntries: [],
          testability,
          network: results.flatMap((r) =>
            (r.harEntries ?? []).map((n) => ({
              url: n.url,
              method: n.method,
              status: n.status,
              durationMs: n.duration,
            }))
          ),
          screenshots: Object.fromEntries(
            results.flatMap((r) =>
              (r.steps ?? [])
                .filter((st) => st.screenshot)
                .map((st) => [`${r.testCaseId}:${st.step.order}`, st.screenshot as string])
            )
          ),
        });
        return { success: true, trace: serializeTrace(trace), summary: formatTraceSummary(trace) };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'EXPORT_TESTABILITY_REPORT': {
      // §5: telling a team which elements lack stable identifiers is a product
      // output, not a failure report.
      try {
        const results = await getRunResults(message.payload.runId);
        if (results.length === 0) return { success: false, error: 'No results found' };
        const report = approximateTestability(results);
        return { success: true, report, text: formatTestabilityReport(report) };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'EXPORT_JSON_REPORT': {
      try {
        const results = await getRunResults(message.payload.runId);
        if (results.length === 0) return { success: false, error: 'No results found' };
        const report = generateJsonReport(results);
        return { success: true, report };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'GET_TEST_TRENDS': {
      try {
        const trends = await computeTestTrends();
        return { success: true, trends };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Video Recording ──────────────────────────────────────────────────
    case 'START_SCREENCAST': {
      try {
        await startScreencast(message.payload.tabId);
        return { success: true };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'STOP_SCREENCAST': {
      try {
        const frames = await stopScreencast(message.payload.tabId);
        return { success: true, frameCount: frames.length, frames };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Webhook ──────────────────────────────────────────────────────────
    case 'TEST_WEBHOOK': {
      return await testWebhook(message.payload.url, message.payload.headers);
    }

    // ── Analysis: HAR Impact ────────────────────────────────────────────
    case 'GET_HAR_IMPACT': {
      try {
        const results = await getRunResults(message.payload?.runId);
        const report = await analyzeHARImpact(results, undefined, parsedApiSpec ?? undefined);
        const formatted = formatHARImpactReport(report);
        broadcastToSidebar({
          type: 'HAR_IMPACT_COMPLETE',
          payload: {
            scope: await analysisScope(message.payload?.requestId, message.payload?.runId),
            coveragePercent: report.summary.exercisedPercent,
            verifiedPercent: report.summary.verifiedPercent,
            totalEndpoints: report.summary.totalEndpoints,
            verified: report.summary.verified,
            exercised: report.summary.exercised,
            gaps: report.summary.observedOnly,
            inventorySource: report.summary.inventorySource,
            report: formatted,
          },
        });
        return { success: true, summary: report.summary };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Analysis: Accessibility Audit ────────────────────────────────────
    case 'RUN_A11Y_AUDIT': {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.id || !tab.url) return { success: false, error: 'No active tab' };
        const result = await runAccessibilityAudit(tab.id, tab.url, tab.title ?? '');
        const formatted = formatA11yReport([result]);
        broadcastToSidebar({
          type: 'A11Y_AUDIT_COMPLETE',
          payload: {
            // Accessibility is per-page, so the scope names the page inspected.
            scope: { ...(await analysisScope(message.payload?.requestId)), pageUrl: tab.url },
            totalIssues: result.summary.total,
            critical: result.summary.critical,
            serious: result.summary.serious,
            report: formatted,
          },
        });
        return { success: true, summary: result.summary };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    // ── Analysis: API Contract Validation ────────────────────────────────
    case 'VALIDATE_API_CONTRACTS': {
      try {
        const results = await getRunResults(message.payload?.runId);
        const allHar = results.flatMap((r) => (r.harEntries ?? []) as import('../storage/schemas').CapturedNetworkEntry[]);
        if (allHar.length === 0) {
          return { success: false, error: 'No API traffic captured. Run tests with the debugger attached first.' };
        }
        // No spec is no longer a dead end. The traffic captured during every run can
        // be compared against ITSELF — mixed statuses, mixed content types, server
        // errors — which needs no spec and was previously thrown away.
        if (!parsedApiSpec) {
          // A baseline beats self-consistency when one exists: it can say a field
          // VANISHED, which comparing a run against itself never can.
          const origin = originOfEntries(allHar);
          const baseline = origin ? await loadBaseline(origin) : undefined;
          if (baseline && origin) {
            const diff = diffAgainstBaseline(baseline, buildBaseline(allHar, { origin }));
            broadcastToSidebar({
              type: 'CONTRACT_VALIDATION_COMPLETE',
              payload: {
                scope: await analysisScope(message.payload?.requestId, message.payload?.runId),
                violations: diff.summary.breaking + diff.summary.additive,
                errors: diff.summary.breaking,
                warnings: diff.summary.additive,
                report: formatBaselineDiff(diff),
              },
            });
            return { success: true };
          }
          const observed = analyzeObservedTraffic(allHar);
          broadcastToSidebar({
            type: 'CONTRACT_VALIDATION_COMPLETE',
            payload: {
              scope: await analysisScope(message.payload?.requestId, message.payload?.runId),
              violations: observed.findings.length,
              errors: observed.findings.filter((f) => f.severity === 'high').length,
              warnings: observed.findings.filter((f) => f.severity !== 'high').length,
              report: formatObservedContractReport(observed),
            },
          });
          return { success: true };
        }
        const report = validateAgainstSpec(allHar, parsedApiSpec);
        const formatted = formatContractReport(report);
        broadcastToSidebar({
          type: 'CONTRACT_VALIDATION_COMPLETE',
          payload: {
            scope: await analysisScope(message.payload?.requestId, message.payload?.runId),
            violations: report.violations.length,
            errors: report.summary.errors,
            warnings: report.summary.warnings,
            report: formatted,
          },
        });
        return { success: true, summary: report.summary };
      } catch (err) {
        return { success: false, error: String(err) };
      }
    }

    case 'CAPTURE_API_BASELINE': {
      const results = await getRunResults();
      const allHar = results.flatMap((r) => (r.harEntries ?? []) as import('../storage/schemas').CapturedNetworkEntry[]);
      const withSchema = allHar.filter((e) => e.responseSchema);
      if (withSchema.length === 0) {
        return {
          success: false,
          error:
            'No response schemas captured. Run tests with the debugger attached — only ' +
            'JSON responses under 256KB from allowlisted origins contribute a schema.',
        };
      }
      const origin = originOfEntries(allHar);
      if (!origin) return { success: false, error: 'Could not determine the app origin from captured traffic.' };
      const baseline = buildBaseline(allHar, { origin, label: `captured from ${results.length} result(s)` });
      await saveBaseline(baseline);
      return { success: true, summary: { endpoints: Object.keys(baseline.endpoints).length, origin } };
    }

    case 'CLEAR_API_BASELINE': {
      const results = await getRunResults();
      const origin = originOfEntries(
        results.flatMap((r) => (r.harEntries ?? []) as import('../storage/schemas').CapturedNetworkEntry[])
      );
      if (origin) await clearBaseline(origin);
      return { success: true };
    }

    case 'GET_COST_REPORT': {
      const settings = await settingsStorage.get();
      const report = formatCostReport(
        { startedAt: (await chrome.storage.local.get(COST_KEY))[COST_KEY]?.savedAt
            ? new Date((await chrome.storage.local.get(COST_KEY))[COST_KEY].savedAt).toISOString()
            : undefined },
        settings.model
      );
      broadcastToSidebar({
        type: 'COST_REPORT_COMPLETE',
        // Cost is session-wide, not per app or run, so only the request is echoed.
        payload: { report, scope: { requestId: message.payload?.requestId } },
      });
      return { success: true };
    }

    case 'RESET_COST_COUNTERS': {
      resetTokenUsage();
      await chrome.storage.local.remove(COST_KEY);
      return { success: true };
    }

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

/** The origin most of the captured traffic belongs to — the app under test. */
function originOfEntries(entries: readonly { url: string }[]): string | undefined {
  const counts = new Map<string, number>();
  for (const e of entries) {
    try {
      const origin = new URL(e.url).origin;
      counts.set(origin, (counts.get(origin) ?? 0) + 1);
    } catch { /* skip unparseable */ }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * Shared setup for the single-test entry points that need a prepared runtime
 * (stability gate, resume) rather than the fire-and-forget RUN_TEST path.
 *
 * Returns either the pieces needed to execute, or the same `{ success: false }`
 * shape the message handlers return, so the caller can forward it unchanged.
 */
async function prepareSingleTestRun(testCaseId: string): Promise<
  | { testCase: TestCase; tabId: number; services: ExecutionServices; warnings: string[] }
  | { success: false; error: string; warnings?: string[] }
> {
  const settings = await settingsStorage.get();
  if (!hasAiAccess(settings)) {
    return { success: false, error: 'API key not configured' };
  }

  const testCase = await testCaseDB.get(testCaseId);
  if (!testCase) {
    return { success: false, error: 'Test case not found' };
  }

  const preflight = await validateExecutionPreflight([testCase]);
  if (!preflight.ok) {
    return {
      success: false,
      error: summarizePreflightIssues(preflight.blockers).join(' '),
      warnings: summarizePreflightIssues(preflight.warnings),
    };
  }

  const tabId = preflight.activeTabId;
  if (!tabId) {
    return { success: false, error: 'No active tab found' };
  }

  const aiClient = createAIClientFromSettings(settings);

  return {
    testCase,
    tabId,
    services: createAiExecutionServices(aiClient, {
      aiAssertions: true,
      indexedElementSelection: settings.indexedElementSelection === true,
    }),
    warnings: summarizePreflightIssues(preflight.warnings),
  };
}

async function getSelectedTests(testCaseIds: string[]) {
  const allTests = await testCaseDB.getAll();
  const byId = new Map(allTests.map((testCase) => [testCase.id, testCase]));
  return testCaseIds
    .map((testCaseId) => byId.get(testCaseId))
    .filter((testCase): testCase is TestCase => Boolean(testCase));
}

async function getRunnableTests(rerunAll: boolean) {
  const allTests = await testCaseDB.getAll();
  return rerunAll
    ? allTests
    : allTests.filter((testCase) => testCase.status === 'pending' || testCase.status === 'error');
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepalive') {
    log.debug('Service worker keepalive');
  }
});
