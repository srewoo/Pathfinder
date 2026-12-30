/**
 * Network / API assertion oracle.
 *
 * Evaluates `api_called` / `api_not_called` / `api_status` assertions against the
 * HAR entries captured by the CDP Network domain during execution. Unlike DOM
 * assertions (run in the content script), these are evaluated in the executor
 * because the request/response data lives in the CDP client, not the page.
 *
 * assertExpected grammar (whitespace-separated):
 *   api_called / api_not_called : "[METHOD] <urlSubstring>"
 *   api_status                  : "[METHOD] <urlSubstring> <status>"
 * where METHOD is an optional HTTP verb (GET/POST/…) and status is an exact code
 * ("200") or a class ("2xx", "4xx", "5xx").
 *
 * Examples:
 *   api_called      "POST /api/login"
 *   api_not_called  "/api/error"
 *   api_status      "POST /api/login 200"
 *   api_status      "/api/orders 2xx"
 */
import type { ExecutionStep } from '../../storage/schemas';
import { getHAREntries, isAttached } from '../cdp/cdp-client';

import { evaluateNetworkSpec, type NetworkAssertionResult } from './network-spec';

export {
  isNetworkAssertion,
  parseNetworkSpec,
  networkEntryMatches,
  type AssertionSpec,
  type NetworkAssertionResult,
} from './network-spec';

/**
 * Evaluate a network assertion against the tab's captured HAR. Requires an
 * active CDP capture — fails loudly (not silently) when unavailable so the user
 * knows the oracle couldn't run rather than seeing a false pass.
 */
export function evaluateNetworkAssertion(step: ExecutionStep, tabId: number): NetworkAssertionResult {
  if (!isAttached(tabId)) {
    return {
      passed: false,
      error: 'Network assertion requires CDP request capture, which is not active for this run. Enable CDP execution mode.',
    };
  }
  return evaluateNetworkSpec(step, getHAREntries(tabId));
}
