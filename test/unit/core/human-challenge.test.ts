import { describe, it, expect, vi } from 'vitest';
import { detectChallenge, waitForHumanIfChallenged, type ChallengeSignals } from '../../../src/core/executor/human-challenge';

const signals = (over: Partial<ChallengeSignals> = {}): ChallengeSignals => ({
  url: 'https://app.test/dashboard',
  text: 'welcome back',
  frameSources: [],
  hasCaptchaWidget: false,
  hasOneTimeCodeInput: false,
  ...over,
});

describe('detectChallenge', () => {
  it('given_an_ordinary_page_then_no_challenge', () => {
    expect(detectChallenge(signals())).toBeNull();
  });
  it('given_a_recaptcha_or_turnstile_frame_then_captcha', () => {
    expect(detectChallenge(signals({ frameSources: ['https://www.google.com/recaptcha/api2/anchor?k=x'] }))?.kind).toBe('captcha');
    expect(detectChallenge(signals({ frameSources: ['https://challenges.cloudflare.com/cdn-cgi/x'] }))?.kind).toBe('captcha');
  });
  it('given_a_captcha_widget_or_human_check_text_then_captcha', () => {
    expect(detectChallenge(signals({ hasCaptchaWidget: true }))?.kind).toBe('captcha');
    expect(detectChallenge(signals({ text: 'please verify you are human to continue' }))?.kind).toBe('captcha');
  });
  it('given_a_one_time_code_input_then_mfa', () => {
    expect(detectChallenge(signals({ hasOneTimeCodeInput: true }))?.kind).toBe('mfa');
  });
  it('given_mfa_wording_on_a_challenge_url_then_mfa', () => {
    expect(detectChallenge(signals({ url: 'https://app.test/login/mfa', text: 'open your authenticator app' }))?.kind).toBe('mfa');
  });
  it('given_mfa_wording_on_a_settings_page_then_no_challenge', () => {
    expect(detectChallenge(signals({ url: 'https://app.test/settings/security', text: 'set up two-factor with an authenticator app' }))).toBeNull();
  });
});

describe('waitForHumanIfChallenged', () => {
  const sleep = () => Promise.resolve();

  it('given_no_challenge_then_it_returns_at_once_without_notifying', async () => {
    const notify = vi.fn();
    const result = await waitForHumanIfChallenged({ read: async () => signals(), notify, sleep });
    expect(result).toEqual({ challenged: false, resolved: true });
    expect(notify).not.toHaveBeenCalled();
  });

  it('given_a_challenge_that_clears_then_it_resolves_and_notifies_both_ends', async () => {
    const reads = [signals({ hasOneTimeCodeInput: true }), signals({ hasOneTimeCodeInput: true }), signals()];
    const notify = vi.fn();
    const focus = vi.fn().mockResolvedValue(undefined);
    const result = await waitForHumanIfChallenged({ read: async () => reads.shift() ?? signals(), notify, focus, sleep });
    expect(result).toMatchObject({ challenged: true, resolved: true });
    expect(focus).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenNthCalledWith(1, expect.objectContaining({ waiting: true }));
    expect(notify).toHaveBeenLastCalledWith({ waiting: false, resolved: true });
  });

  it('given_a_challenge_never_cleared_then_it_times_out_unresolved', async () => {
    const result = await waitForHumanIfChallenged({
      read: async () => signals({ hasCaptchaWidget: true }),
      sleep: () => new Promise((r) => setTimeout(r, 5)),
      timeoutMs: 30,
      pollMs: 5,
    });
    expect(result).toMatchObject({ challenged: true, resolved: false });
  });

  it('given_the_run_is_stopped_while_waiting_then_it_stops_waiting', async () => {
    const signal = { aborted: false };
    const result = await waitForHumanIfChallenged({
      read: async () => signals({ hasCaptchaWidget: true }),
      sleep: async () => { signal.aborted = true; },
      signal,
    });
    expect(result.resolved).toBe(false);
  });

  it('given_the_page_cannot_be_read_then_it_is_treated_as_no_challenge', async () => {
    const result = await waitForHumanIfChallenged({ read: async () => { throw new Error('detached'); }, sleep });
    expect(result.challenged).toBe(false);
  });
});
