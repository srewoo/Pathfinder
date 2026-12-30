/**
 * Unattended runner: replay exported plans in headless Chromium.
 *
 * Deterministic by construction — it executes saved steps and makes no AI
 * calls, so a CI run costs nothing and cannot be talked into a different test.
 * The verdict rules are the extension's own: a test whose writes were blocked,
 * or that submits and checks nothing, is NEEDS_REVIEW, not PASS.
 */
import { readFile, writeFile } from 'node:fs/promises';
import type { Browser } from 'playwright';
import { parseArgs, USAGE, type CliOptions } from './args';
import { selectTests, type RunnableTest, type Selection } from './plan-file';
import { runStep } from './step-runner';
import type { ObservedRequest } from '../core/executor/network-spec';
import { blockedRequestFindings, uncheckedOutcomeFinding } from '../core/executor/run-integrity';
import type { LedgerEntry } from '../core/safety/mutation-ledger';
import { summarize, toJUnitXml, toResultJson, type ExportRun, type ExportStep, type ExportTestResult } from '../core/report/junit-export';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

interface Output {
  log: (line: string) => void;
  error: (line: string) => void;
}

async function runOne(browser: Browser, test: RunnableTest, options: CliOptions): Promise<ExportTestResult> {
  const startedAt = new Date();
  const context = await browser.newContext();
  const page = await context.newPage();
  const requests: ObservedRequest[] = [];
  const refused: LedgerEntry[] = [];

  page.on('response', (response) => {
    requests.push({ url: response.url(), method: response.request().method(), status: response.status() });
  });
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));

  if (!options.allowWrites) {
    await context.route('**/*', (route) => {
      const request = route.request();
      if (WRITE_METHODS.has(request.method().toUpperCase())) {
        refused.push({ at: Date.now(), url: request.url(), method: request.method(), outcome: 'refused', rule: 'method' });
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
  }

  const steps: ExportStep[] = [];
  let failure: string | undefined;
  try {
    if (test.startUrl) {
      await page.goto(test.startUrl, { timeout: 30_000, waitUntil: 'load' }).catch((err: Error) => {
        failure = `Could not open ${test.startUrl}: ${err.message.split('\n')[0]}`;
      });
    }
    for (const step of test.steps) {
      if (failure) {
        steps.push({ order: step.order, description: step.description, status: 'skipped', durationMs: 0 });
        continue;
      }
      const t0 = Date.now();
      const outcome = await runStep(step, { page, requests, timeoutMs: options.timeoutMs });
      steps.push({ order: step.order, description: step.description, status: outcome.status, durationMs: Date.now() - t0, error: outcome.error });
      if (outcome.status === 'failed') failure = `Step ${step.order} (${step.description}): ${outcome.error}`;
    }
  } finally {
    await context.close().catch(() => undefined);
  }

  const base = { id: test.id, name: test.title, durationMs: Date.now() - startedAt.getTime(), startedAt: startedAt.toISOString(), steps, healedLocatorCount: 0 };
  if (failure) {
    // A failure in a read-only run is very often the blocked write itself.
    const reason =
      refused.length > 0 && !options.allowWrites
        ? `${failure} Note: ${refused.length} write request(s) were blocked because this run is read-only; pass --allow-writes to run against a test environment.`
        : failure;
    return { ...base, verdict: 'FAIL', errorMessage: reason, verdictReason: reason };
  }

  const findings = [...blockedRequestFindings(refused, options.allowWrites), uncheckedOutcomeFinding(test.steps)].filter(
    (f): f is NonNullable<typeof f> => f !== undefined
  );
  if (findings.length > 0) {
    const reason = findings
      .map((f) => `${f.message} [${f.evidence}]`)
      .join(' ')
      .replace('Turn on "Allow tests to write to the app" (Tests tab) and run again against a test environment.', 'Pass --allow-writes to run against a test environment.');
    return { ...base, verdict: 'NEEDS_REVIEW', verdictReason: reason };
  }
  return { ...base, verdict: 'PASS' };
}

function report(run: ExportRun, selection: Selection, out: Output): void {
  for (const r of run.results) {
    const mark = r.verdict === 'PASS' ? 'PASS  ' : r.verdict === 'NEEDS_REVIEW' ? 'REVIEW' : 'FAIL  ';
    out.log(`${mark} ${r.name} (${(r.durationMs / 1000).toFixed(1)}s)`);
    if (r.verdict !== 'PASS' && r.verdictReason) out.log(`       ${r.verdictReason}`);
  }
  for (const s of selection.skipped) out.log(`SKIP   ${s.title} — ${s.reason}`);
  const summary = summarize(run);
  out.log(
    `\n${summary.passed} passed, ${summary.needsReview} need review, ${summary.failed} failed, ` +
      `${selection.skipped.length} skipped, of ${summary.total + selection.skipped.length}`
  );
}

/** Exit code for a finished run. Nothing run is not a pass. */
export function exitCodeFor(run: ExportRun, options: Pick<CliOptions, 'failOnReview'>): number {
  const summary = summarize(run);
  if (summary.total === 0) return EXIT.failed;
  if (summary.failed > 0) return EXIT.failed;
  if (options.failOnReview && summary.needsReview > 0) return EXIT.failed;
  return EXIT.ok;
}

export async function main(argv: readonly string[], out: Output = { log: console.log, error: console.error }): Promise<number> {
  const args = parseArgs(argv);
  if (args.kind === 'help') {
    out.log(USAGE);
    return EXIT.ok;
  }
  if (args.kind === 'error') {
    out.error(`${args.message}\n\n${USAGE}`);
    return EXIT.usage;
  }
  const { options } = args;

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(options.file, 'utf8'));
  } catch (err) {
    out.error(`Could not read ${options.file}: ${err instanceof Error ? err.message : String(err)}`);
    return EXIT.usage;
  }
  const loaded = selectTests(raw, { grep: options.grep, baseUrl: options.baseUrl });
  if (!loaded.ok) {
    out.error(loaded.error);
    return EXIT.usage;
  }
  const { selection } = loaded;
  if (selection.runnable.length === 0) {
    for (const s of selection.skipped) out.log(`SKIP   ${s.title} — ${s.reason}`);
    out.error('No test in this file can run. Nothing was tested.');
    return EXIT.failed;
  }

  const { chromium } = await import('playwright');
  let browser: Browser;
  try {
    browser = await chromium.launch({
      headless: !options.headed,
      // For machines where the browser is managed outside Playwright's cache.
      executablePath: process.env.PATHFINDER_CHROMIUM_PATH || undefined,
    });
  } catch (err) {
    out.error(
      `Could not start Chromium: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}\n` +
        `Install it with "npx playwright install chromium", or set PATHFINDER_CHROMIUM_PATH to a Chromium binary.`
    );
    return EXIT.usage;
  }
  const startedAt = new Date();
  const results: ExportTestResult[] = [];
  try {
    for (const test of selection.runnable) results.push(await runOne(browser, test, options));
  } finally {
    await browser.close().catch(() => undefined);
  }

  const run: ExportRun = {
    runId: `cli-${startedAt.getTime()}`,
    suiteName: 'Pathfinder',
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    results,
  };
  report(run, selection, out);
  if (options.junit) await writeFile(options.junit, toJUnitXml(run));
  if (options.json) await writeFile(options.json, toResultJson(run));
  return exitCodeFor(run, options);
}
