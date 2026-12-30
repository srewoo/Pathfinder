/**
 * Command-line arguments for the unattended runner.
 *
 * Parsed by hand: the surface is a dozen flags, and a dependency for that would
 * be one more package to audit.
 */
export interface CliOptions {
  /** Plans file exported from the Tests tab ("Export plans"). */
  file: string;
  /** Run against this origin instead of the one the tests were recorded on. */
  baseUrl?: string;
  junit?: string;
  json?: string;
  /** Let tests send POST/PUT/PATCH/DELETE. Off by default, as in the extension. */
  allowWrites: boolean;
  headed: boolean;
  /** Only run tests whose title contains this text (case-insensitive). */
  grep?: string;
  /** Per-step timeout in milliseconds. */
  timeoutMs: number;
  /** Exit non-zero on NEEDS_REVIEW as well as FAIL. */
  failOnReview: boolean;
}

export type ParsedArgs = { kind: 'run'; options: CliOptions } | { kind: 'help' } | { kind: 'error'; message: string };

export const USAGE = `Pathfinder unattended runner

Replays tests exported from the extension (Tests tab → More runs → Export plans)
in headless Chromium. No AI calls are made: each test runs the plan that last
passed in the extension. Tests that have never passed there have no plan and
are reported as skipped.

Usage:
  npm run test:ci -- <plans.json> [options]

Options:
  --base-url <url>     Run against this origin instead of the recorded one
  --junit <file>       Write a JUnit XML report
  --json <file>        Write a JSON report
  --allow-writes       Let tests send POST/PUT/PATCH/DELETE (default: blocked)
  --fail-on-review     Exit 1 when any test needs review, not only on failure
  --grep <text>        Only run tests whose title contains <text>
  --timeout <ms>       Per-step timeout (default 10000)
  --headed             Show the browser
  -h, --help           Show this help

Exit codes: 0 all passed · 1 a test failed (or needs review with --fail-on-review)
            2 bad arguments or unreadable plans file`;

const VALUE_FLAGS = new Set(['--base-url', '--junit', '--json', '--grep', '--timeout']);
const DEFAULT_TIMEOUT_MS = 10_000;

export function parseArgs(argv: readonly string[]): ParsedArgs {
  if (argv.includes('-h') || argv.includes('--help')) return { kind: 'help' };

  const values = new Map<string, string>();
  const flags = new Set<string>();
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return { kind: 'error', message: `${arg} needs a value` };
      values.set(arg, value);
      i++;
    } else if (arg === '--allow-writes' || arg === '--fail-on-review' || arg === '--headed') {
      flags.add(arg);
    } else if (arg.startsWith('-')) {
      return { kind: 'error', message: `Unknown option: ${arg}` };
    } else {
      positional.push(arg);
    }
  }

  if (positional.length !== 1) {
    return { kind: 'error', message: positional.length === 0 ? 'Give the path to a plans file' : 'Give exactly one plans file' };
  }

  const baseUrl = values.get('--base-url');
  if (baseUrl !== undefined) {
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('scheme');
    } catch {
      return { kind: 'error', message: `--base-url must be an http(s) URL, got "${baseUrl}"` };
    }
  }

  const timeoutRaw = values.get('--timeout');
  const timeoutMs = timeoutRaw === undefined ? DEFAULT_TIMEOUT_MS : Number(timeoutRaw);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 600_000) {
    return { kind: 'error', message: `--timeout must be a whole number of milliseconds between 100 and 600000` };
  }

  return {
    kind: 'run',
    options: {
      file: positional[0],
      baseUrl,
      junit: values.get('--junit'),
      json: values.get('--json'),
      grep: values.get('--grep'),
      timeoutMs,
      allowWrites: flags.has('--allow-writes'),
      failOnReview: flags.has('--fail-on-review'),
      headed: flags.has('--headed'),
    },
  };
}
