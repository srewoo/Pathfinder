/**
 * Pause a run on a tab until a person clears a CAPTCHA or second factor.
 *
 * The browser wiring for `human-challenge.ts`: reads the page through the
 * driver, brings the tab forward, and tells the panel through the notifier port.
 */
import { evaluateInTab } from '../step-executor';
import {
  CHALLENGE_SIGNALS_EXPR,
  notifyHumanChallenge,
  waitForHumanIfChallenged,
  type ChallengeSignals,
  type HumanWaitResult,
} from './human-challenge';

export function pauseForHumanChallenge(tabId: number, signal?: { aborted: boolean }): Promise<HumanWaitResult> {
  return waitForHumanIfChallenged({
    read: () => evaluateInTab<ChallengeSignals>(tabId, CHALLENGE_SIGNALS_EXPR),
    notify: (state) => notifyHumanChallenge(tabId, state),
    signal,
  });
}
