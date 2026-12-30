import { describe, it, expect } from 'vitest';
import { parseArgs } from '../../../src/cli/args';
import { NO_PLAN_REASON, rebase, selectTests } from '../../../src/cli/plan-file';
import { EXIT, exitCodeFor, main } from '../../../src/cli/run';
import type { ExportRun, ExportTestResult } from '../../../src/core/report/junit-export';

describe('parseArgs', () => {
  it('given_a_file_and_no_flags_then_safe_defaults', () => {
    const r = parseArgs(['plans.json']);
    expect(r).toEqual({
      kind: 'run',
      options: { file: 'plans.json', baseUrl: undefined, junit: undefined, json: undefined, grep: undefined, timeoutMs: 10_000, allowWrites: false, failOnReview: false, headed: false },
    });
  });
  it('given_every_flag_then_each_is_read', () => {
    const r = parseArgs(['p.json', '--base-url', 'https://staging.test', '--junit', 'o.xml', '--json', 'o.json', '--grep', 'login', '--timeout', '2500', '--allow-writes', '--fail-on-review', '--headed']);
    expect(r.kind === 'run' && r.options).toMatchObject({ baseUrl: 'https://staging.test', junit: 'o.xml', json: 'o.json', grep: 'login', timeoutMs: 2500, allowWrites: true, failOnReview: true, headed: true });
  });
  it('given_help_then_help', () => {
    expect(parseArgs(['--help']).kind).toBe('help');
  });
  it('given_bad_input_then_an_error_naming_it', () => {
    expect(parseArgs([])).toMatchObject({ kind: 'error' });
    expect(parseArgs(['a.json', 'b.json'])).toMatchObject({ kind: 'error' });
    expect(parseArgs(['a.json', '--nope'])).toMatchObject({ kind: 'error', message: 'Unknown option: --nope' });
    expect(parseArgs(['a.json', '--junit'])).toMatchObject({ kind: 'error', message: '--junit needs a value' });
    expect(parseArgs(['a.json', '--base-url', 'ftp://x'])).toMatchObject({ kind: 'error' });
    expect(parseArgs(['a.json', '--timeout', 'soon'])).toMatchObject({ kind: 'error' });
    expect(parseArgs(['a.json', '--timeout', '5'])).toMatchObject({ kind: 'error' });
  });
});

const step = (order: number, extra: Record<string, unknown> = {}) => ({ order, action: 'click', selector: '#a', description: `step ${order}`, ...extra });

describe('selectTests', () => {
  const file = {
    version: '1',
    testCases: [
      { id: 't1', title: 'Create a project', startUrl: 'https://app.test/projects', preplan: [step(2), step(1, { action: 'navigate', value: 'https://app.test/projects?x=1' })] },
      { id: 't2', title: 'Cached plan only', startUrl: 'https://app.test/' },
      { id: 't3', title: 'Never passed' },
      { id: 't4', title: 'Flaky login', quarantined: true, preplan: [step(1)] },
    ],
    plans: { t2: [step(1)] },
  };

  it('given_a_mixed_file_then_runnable_and_skipped_are_separated_with_reasons', () => {
    const r = selectTests(file);
    expect(r.ok && r.selection.runnable.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(r.ok && r.selection.skipped).toEqual([
      { id: 't3', title: 'Never passed', reason: NO_PLAN_REASON },
      { id: 't4', title: 'Flaky login', reason: 'quarantined in the extension' },
    ]);
  });
  it('given_steps_out_of_order_then_they_run_in_order', () => {
    const r = selectTests(file);
    expect(r.ok && r.selection.runnable[0].steps.map((s) => s.order)).toEqual([1, 2]);
  });
  it('given_a_base_url_then_same_origin_urls_move_and_others_do_not', () => {
    const r = selectTests(file, { baseUrl: 'https://staging.test:8443/ignored' });
    expect(r.ok && r.selection.runnable[0].startUrl).toBe('https://staging.test:8443/projects');
    expect(r.ok && r.selection.runnable[0].steps[0].value).toBe('https://staging.test:8443/projects?x=1');
    expect(rebase('https://other.test/a', 'https://app.test', 'https://staging.test')).toBe('https://other.test/a');
  });
  it('given_grep_then_only_matching_titles_are_considered', () => {
    const r = selectTests(file, { grep: 'PROJECT' });
    expect(r.ok && r.selection.runnable.map((t) => t.id)).toEqual(['t1']);
    expect(r.ok && r.selection.skipped).toEqual([]);
  });
  it('given_something_that_is_not_a_plans_file_then_an_error_says_where', () => {
    expect(selectTests({ hello: 1 })).toMatchObject({ ok: false });
    expect(selectTests({ version: '1', testCases: [{ id: 'x' }] })).toMatchObject({ ok: false });
    expect(selectTests(null)).toMatchObject({ ok: false });
  });
});

describe('exitCodeFor', () => {
  const result = (verdict: ExportTestResult['verdict']): ExportTestResult => ({ id: 'a', name: 'a', verdict, durationMs: 1, startedAt: '', steps: [], healedLocatorCount: 0 });
  const run = (...verdicts: ExportTestResult['verdict'][]): ExportRun => ({ runId: 'r', suiteName: 's', startedAt: '', durationMs: 1, results: verdicts.map(result) });

  it('given_all_pass_then_zero', () => {
    expect(exitCodeFor(run('PASS', 'PASS'), { failOnReview: false })).toBe(EXIT.ok);
  });
  it('given_a_failure_then_one', () => {
    expect(exitCodeFor(run('PASS', 'FAIL'), { failOnReview: false })).toBe(EXIT.failed);
  });
  it('given_needs_review_then_it_blocks_only_when_asked_to', () => {
    expect(exitCodeFor(run('PASS', 'NEEDS_REVIEW'), { failOnReview: false })).toBe(EXIT.ok);
    expect(exitCodeFor(run('PASS', 'NEEDS_REVIEW'), { failOnReview: true })).toBe(EXIT.failed);
  });
  it('given_nothing_ran_then_it_is_not_a_pass', () => {
    expect(exitCodeFor(run(), { failOnReview: false })).toBe(EXIT.failed);
  });
});

describe('main', () => {
  const capture = () => {
    const lines: string[] = [];
    return { lines, out: { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) } };
  };
  it('given_help_then_usage_and_zero', async () => {
    const { lines, out } = capture();
    expect(await main(['--help'], out)).toBe(EXIT.ok);
    expect(lines.join('\n')).toContain('Usage:');
  });
  it('given_bad_arguments_or_a_missing_file_then_two', async () => {
    expect(await main([], capture().out)).toBe(EXIT.usage);
    expect(await main(['/nonexistent/plans.json'], capture().out)).toBe(EXIT.usage);
  });
});
