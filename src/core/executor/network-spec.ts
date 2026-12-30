/**
 * Network assertion grammar and matching — pure, with no browser dependency.
 *
 * Split from `network-assertion.ts` so the command-line runner can evaluate the
 * same assertions against requests Playwright observed, using the exact
 * predicate the extension uses against CDP capture.
 */
import type { ExecutionStep, AssertType } from '../../storage/schemas';

const NETWORK_ASSERT_TYPES = new Set<AssertType>(['api_called', 'api_not_called', 'api_status']);
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export interface NetworkAssertionResult {
  passed: boolean;
  error?: string;
}

/** True when this step is an API/network assertion evaluated against HAR. */
export function isNetworkAssertion(step: ExecutionStep): boolean {
  return step.action === 'assert' && !!step.assertType && NETWORK_ASSERT_TYPES.has(step.assertType);
}

export interface AssertionSpec {
  method?: string;
  urlSubstring: string;
  status?: string;
}

/** Parse the assertExpected string into { method?, urlSubstring, status? }. */
export function parseNetworkSpec(raw: string, needsStatus: boolean): AssertionSpec | null {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  let method: string | undefined;
  if (HTTP_METHODS.has(tokens[0].toUpperCase())) {
    method = tokens.shift()!.toUpperCase();
  }

  let status: string | undefined;
  if (needsStatus) {
    // The trailing token is the status code / class.
    const last = tokens[tokens.length - 1];
    if (last && /^\d{3}$|^[1-5]xx$/i.test(last)) {
      status = tokens.pop()!.toLowerCase();
    } else {
      return null; // api_status requires a parseable status
    }
  }

  const urlSubstring = tokens.join(' ').trim();
  if (!urlSubstring) return null;
  return { method, urlSubstring, status };
}

function statusMatches(actual: number, expected: string): boolean {
  if (/^\d{3}$/.test(expected)) return actual === Number(expected);
  // Class match: "2xx" → 200-299
  const cls = Number(expected[0]);
  return Math.floor(actual / 100) === cls;
}

/**
 * Does this captured request satisfy the assertion's target?
 *
 * Exported so coverage analysis can attribute a *passing* assertion to the
 * concrete requests it was checking. Reusing the same predicate is the point:
 * an endpoint is only reported as verified if the assertion that passed would
 * genuinely have matched that request.
 */
export function networkEntryMatches(
  // Narrowed to what the predicate actually reads, so it works against both the
  // live HAR entries and the reduced entries persisted on a result.
  entry: { url: string; method: string },
  spec: AssertionSpec
): boolean {
  if (spec.method && entry.method.toUpperCase() !== spec.method) return false;
  return entry.url.includes(spec.urlSubstring);
}

/** The minimum a captured request must carry to be asserted on. */
export interface ObservedRequest {
  url: string;
  method: string;
  status: number;
}

/** Evaluate a network assertion step against a list of observed requests. */
export function evaluateNetworkSpec(step: ExecutionStep, entries: readonly ObservedRequest[]): NetworkAssertionResult {
  const needsStatus = step.assertType === 'api_status';
  const spec = parseNetworkSpec(step.assertExpected ?? '', needsStatus);
  if (!spec) {
    return {
      passed: false,
      error: `Could not parse network assertion "${step.assertExpected ?? ''}". Expected "[METHOD] urlSubstring${needsStatus ? ' status' : ''}".`,
    };
  }

  const matches = entries.filter((e) => networkEntryMatches(e, spec));
  const label = `${spec.method ? spec.method + ' ' : ''}${spec.urlSubstring}`;

  switch (step.assertType) {
    case 'api_called':
      return matches.length > 0
        ? { passed: true }
        : { passed: false, error: `Expected an API request matching "${label}" but none was observed (${entries.length} request(s) captured).` };

    case 'api_not_called':
      return matches.length === 0
        ? { passed: true }
        : { passed: false, error: `Expected NO API request matching "${label}", but ${matches.length} was/were observed (e.g. ${matches[0].method} ${matches[0].url}).` };

    case 'api_status': {
      const withStatus = matches.filter((e) => statusMatches(e.status, spec.status!));
      if (withStatus.length > 0) return { passed: true };
      const observed = matches.length > 0
        ? `matching requests returned: ${[...new Set(matches.map((m) => m.status))].join(', ')}`
        : 'no matching request was observed';
      return { passed: false, error: `Expected "${label}" to return ${spec.status}, but ${observed}.` };
    }

    default:
      return { passed: false, error: `Unsupported network assertion: ${String(step.assertType)}` };
  }
}
