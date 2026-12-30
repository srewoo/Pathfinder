/**
 * Steps only a person can do: a CAPTCHA, or a second factor.
 *
 * Nothing here tries to solve either. When a run reaches one it stops, says so,
 * brings the tab forward and waits for the person to complete it, then carries
 * on. Without this a run met the challenge page, failed every following step
 * against it, and reported those failures as if the application were broken.
 */
import { createLogger } from '../../utils/logger';

const log = createLogger('human-challenge');

export type ChallengeKind = 'captcha' | 'mfa';

export interface HumanChallenge {
  kind: ChallengeKind;
  /** What was seen, for the message shown to the user. */
  reason: string;
}

/** Facts read from the page. Kept as data so detection is testable without a browser. */
export interface ChallengeSignals {
  url: string;
  /** Visible text, lowercased, capped. */
  text: string;
  /** `src` of every iframe on the page. */
  frameSources: string[];
  hasCaptchaWidget: boolean;
  hasOneTimeCodeInput: boolean;
}

const CAPTCHA_FRAME_RX = /(recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha|geetest)/i;
const CAPTCHA_TEXT_RX = /(i'?m not a robot|verify (that )?you are (a )?human|complete the captcha|security check to continue|checking your browser)/i;
const MFA_TEXT_RX =
  /(two[- ]factor|2-?step verification|multi[- ]factor|authenticator app|verification code|one[- ]time (pass)?code|security code|enter the (6|six)[- ]digit code|we (sent|texted|emailed) (you )?a code|approve (the )?(sign[- ]?in|login) (request|on your))/i;
const MFA_URL_RX = /(\/|[?&=._-])(mfa|2fa|two-?factor|otp|totp|verify-?code|challenge)([/?&=._-]|$)/i;

export function detectChallenge(signals: ChallengeSignals): HumanChallenge | null {
  const frame = signals.frameSources.find((src) => CAPTCHA_FRAME_RX.test(src));
  if (frame) return { kind: 'captcha', reason: 'a CAPTCHA widget is on the page' };
  if (signals.hasCaptchaWidget) return { kind: 'captcha', reason: 'a CAPTCHA widget is on the page' };
  if (CAPTCHA_TEXT_RX.test(signals.text)) return { kind: 'captcha', reason: 'the page asks you to prove you are human' };

  if (signals.hasOneTimeCodeInput) return { kind: 'mfa', reason: 'the page asks for a one-time code' };
  // Text alone is weak ("verification code" appears in settings pages too), so
  // it only counts on a URL that is itself a challenge step.
  if (MFA_TEXT_RX.test(signals.text) && MFA_URL_RX.test(signals.url)) {
    return { kind: 'mfa', reason: 'the page asks for a second sign-in step' };
  }
  return null;
}

/** Reads `ChallengeSignals` in the page. Returns plain data only. */
export const CHALLENGE_SIGNALS_EXPR = `(() => {
  const frames = Array.from(document.querySelectorAll('iframe')).map((f) => f.getAttribute('src') || '').filter(Boolean).slice(0, 40);
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const widget = Array.from(document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], #captcha, [class*="captcha" i]')).some(visible);
  const otp = Array.from(document.querySelectorAll('input')).some((i) => {
    if (!visible(i)) return false;
    const hint = [i.autocomplete, i.name, i.id, i.getAttribute('aria-label'), i.placeholder].join(' ').toLowerCase();
    return /one-time-code|\\botp\\b|totp|\\bmfa\\b|2fa|verification.?code|security.?code|passcode/.test(hint);
  });
  return {
    url: location.href,
    text: String(document.body ? document.body.innerText || '' : '').toLowerCase().slice(0, 4000),
    frameSources: frames,
    hasCaptchaWidget: widget,
    hasOneTimeCodeInput: otp,
  };
})()`;

export interface WaitForHumanOptions {
  /** Reads the signals from the tab under test. */
  read: () => Promise<ChallengeSignals>;
  /** Told when waiting starts and ends, so the panel can show it. */
  notify?: (state: { waiting: true; challenge: HumanChallenge } | { waiting: false; resolved: boolean }) => void;
  /** Brings the tab to the front so the person can act on it. */
  focus?: () => Promise<void>;
  signal?: { aborted: boolean };
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const HUMAN_WAIT_TIMEOUT_MS = 5 * 60_000;
const HUMAN_POLL_MS = 2_000;

export interface HumanWaitResult {
  /** A challenge was on the page when checked. */
  challenged: boolean;
  /** It was completed before the timeout. Always true when `challenged` is false. */
  resolved: boolean;
  challenge?: HumanChallenge;
}

/**
 * If the page shows a challenge, wait for a person to clear it.
 *
 * Never throws on a read failure: a page that cannot be read is treated as
 * showing no challenge, because blocking a run on an unreadable page would
 * stall it for the full timeout with nothing for anyone to do.
 */
export async function waitForHumanIfChallenged(options: WaitForHumanOptions): Promise<HumanWaitResult> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const read = () => options.read().then(detectChallenge).catch(() => null);

  const challenge = await read();
  if (!challenge) return { challenged: false, resolved: true };

  log.info(`Waiting for a person: ${challenge.reason}`);
  options.notify?.({ waiting: true, challenge });
  await options.focus?.().catch(() => undefined);

  const deadline = Date.now() + (options.timeoutMs ?? HUMAN_WAIT_TIMEOUT_MS);
  let resolved = false;
  while (Date.now() < deadline && !options.signal?.aborted) {
    await sleep(options.pollMs ?? HUMAN_POLL_MS);
    if (!(await read())) {
      resolved = true;
      break;
    }
  }
  options.notify?.({ waiting: false, resolved });
  if (!resolved) log.warn(`Gave up waiting for a person to complete the ${challenge.kind} step`);
  return { challenged: true, resolved, challenge };
}

// ── Port: how the worker tells the panel someone is needed ──────────────────

export type HumanChallengeNotifier = (
  tabId: number,
  state: { waiting: true; challenge: HumanChallenge } | { waiting: false; resolved: boolean }
) => void;

let notifier: HumanChallengeNotifier | undefined;

/** Registered by the service worker; core code holds no messaging dependency. */
export function setHumanChallengeNotifier(fn: HumanChallengeNotifier | undefined): void {
  notifier = fn;
}

export function notifyHumanChallenge(...args: Parameters<HumanChallengeNotifier>): void {
  notifier?.(...args);
}
