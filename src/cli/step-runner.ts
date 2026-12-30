/**
 * Execute one saved step against a Playwright page.
 *
 * The same step vocabulary the extension runs, mapped onto Playwright's own
 * actions and auto-waiting. Anything this runner cannot do faithfully is
 * reported as unsupported and fails the test: running the rest of a test after
 * skipping a step would be a different test from the one that was saved.
 */
import type { Page, Locator as PwLocator } from 'playwright';
import type { ExecutionStep } from '../storage/schemas';
import { evaluateNetworkSpec, isNetworkAssertion, type ObservedRequest } from '../core/executor/network-spec';
import { isAssignedInputType, normalizeForInputType } from '../drivers/typed-values';

export interface StepOutcome {
  status: 'passed' | 'failed';
  error?: string;
}

export interface StepContext {
  page: Page;
  /** Requests observed so far in this test, for network assertions. */
  requests: readonly ObservedRequest[];
  timeoutMs: number;
}

const UNSUPPORTED = new Set(['upload_file', 'if_visible', 'loop', 'capture_value', 'use_captured', 'dismiss_dialog']);

class StepError extends Error {}

function need(value: string | undefined, what: string): string {
  if (value === undefined || value === '') throw new StepError(`the step has no ${what}`);
  return value;
}

async function assertOn(step: ExecutionStep, ctx: StepContext, timeout: number): Promise<void> {
  const { page } = ctx;
  const expected = step.assertExpected ?? '';

  if (step.assertType === 'url') {
    await page.waitForURL((url) => url.href.includes(expected), { timeout }).catch(() => {
      throw new StepError(`expected the URL to contain "${expected}", but it is ${page.url()}`);
    });
    return;
  }

  const target: PwLocator = page.locator(need(step.selector, 'selector'));
  const first = target.first();
  const fail = (message: string): never => {
    throw new StepError(`${message} (${step.selector})`);
  };

  switch (step.assertType) {
    case 'visible':
      await first.waitFor({ state: 'visible', timeout }).catch(() => fail('expected the element to be visible'));
      return;
    case 'not_visible':
      await first.waitFor({ state: 'hidden', timeout }).catch(() => fail('expected the element to be hidden'));
      return;
    case 'exists':
      await first.waitFor({ state: 'attached', timeout }).catch(() => fail('expected the element to exist'));
      return;
    case 'not_exists':
      await first.waitFor({ state: 'detached', timeout }).catch(() => fail('expected the element to be absent'));
      return;
    case 'text':
    case 'not_text': {
      const want = expected.toLowerCase();
      const wantPresent = step.assertType === 'text';
      const deadline = Date.now() + timeout;
      let actual = '';
      // Polled: the text a save produces arrives after the click returns.
      do {
        actual = ((await first.textContent({ timeout: 1000 }).catch(() => null)) ?? '').trim();
        if (actual.toLowerCase().includes(want) === wantPresent) return;
        await page.waitForTimeout(100);
      } while (Date.now() < deadline);
      fail(
        wantPresent
          ? `expected text to contain "${expected}", got "${actual.slice(0, 200)}"`
          : `expected text NOT to contain "${expected}"`
      );
      return;
    }
    case 'value': {
      const actual = await first.inputValue({ timeout });
      if (actual !== expected) fail(`expected value "${expected}", got "${actual}"`);
      return;
    }
    case 'attribute': {
      const actual = await first.getAttribute(need(step.attribute, 'attribute name'), { timeout });
      if (actual !== expected) fail(`expected ${step.attribute}="${expected}", got "${actual ?? ''}"`);
      return;
    }
    case 'enabled':
      if (!(await first.isEnabled({ timeout }))) fail('expected the element to be enabled');
      return;
    case 'disabled':
      if (!(await first.isDisabled({ timeout }))) fail('expected the element to be disabled');
      return;
    case 'count':
    case 'exact_count': {
      const want = Number(expected);
      const actual = await target.count();
      const ok = step.assertType === 'count' ? actual >= want : actual === want;
      if (!ok) fail(`expected ${step.assertType === 'count' ? 'at least ' : 'exactly '}${want} element(s), found ${actual}`);
      return;
    }
    default:
      throw new StepError(`assertion type "${String(step.assertType)}" is not supported by the command-line runner`);
  }
}

async function typeInto(step: ExecutionStep, page: Page, timeout: number): Promise<void> {
  const field = page.locator(need(step.selector, 'selector')).first();
  const text = step.value ?? '';
  const type = await field.getAttribute('type', { timeout });
  if (isAssignedInputType(type)) {
    const value = normalizeForInputType(type ?? '', text);
    if (value === null) throw new StepError(`"${text}" is not a valid value for a ${type} field`);
    await field.fill(value, { timeout });
    return;
  }
  await field.fill(text, { timeout });
}

async function act(step: ExecutionStep, ctx: StepContext): Promise<void> {
  const { page } = ctx;
  const timeout = step.timeout ?? ctx.timeoutMs;
  const el = () => page.locator(need(step.selector, 'selector')).first();

  if (UNSUPPORTED.has(step.action)) {
    throw new StepError(`"${step.action}" steps are not supported by the command-line runner — run this test in the extension`);
  }

  switch (step.action) {
    case 'navigate':
      await page.goto(need(step.value, 'URL'), { timeout: Math.max(timeout, 30_000), waitUntil: 'load' });
      return;
    case 'click':
      await el().click({ timeout });
      return;
    case 'double_click':
      await el().dblclick({ timeout });
      return;
    case 'type':
      await typeInto(step, page, timeout);
      return;
    case 'clear':
      await el().fill('', { timeout });
      return;
    case 'hover':
      await el().hover({ timeout });
      return;
    case 'check':
      await el().check({ timeout });
      return;
    case 'uncheck':
      await el().uncheck({ timeout });
      return;
    case 'select': {
      const value = need(step.value, 'option');
      // By value first, then by visible label: saved steps carry either.
      const byValue = await el().selectOption({ value }, { timeout: Math.min(timeout, 2000) }).catch(() => null);
      if (!byValue) await el().selectOption({ label: value }, { timeout });
      return;
    }
    case 'press_key': {
      const key = need(step.key ?? step.value, 'key').replace(/\bCtrl\b/g, 'Control').replace(/\bCmd\b/g, 'Meta');
      if (step.selector) await el().press(key, { timeout });
      else await page.keyboard.press(key);
      return;
    }
    case 'scroll':
      if (step.selector) await el().scrollIntoViewIfNeeded({ timeout });
      else await page.mouse.wheel(0, 600);
      return;
    case 'drag_drop':
      await el().dragTo(page.locator(need(step.targetSelector, 'drop target')).first(), { timeout });
      return;
    case 'wait':
      if (step.selector) await el().waitFor({ state: 'visible', timeout });
      else await page.waitForTimeout(Math.min(step.timeout ?? 1000, 30_000));
      return;
    case 'assert':
      if (isNetworkAssertion(step)) {
        // Give an in-flight response a moment to land before judging.
        const deadline = Date.now() + Math.min(timeout, 5000);
        let result = evaluateNetworkSpec(step, ctx.requests);
        while (!result.passed && step.assertType !== 'api_not_called' && Date.now() < deadline) {
          await page.waitForTimeout(150);
          result = evaluateNetworkSpec(step, ctx.requests);
        }
        if (!result.passed) throw new StepError(result.error ?? 'network assertion failed');
        return;
      }
      await assertOn(step, ctx, timeout);
      return;
    default:
      throw new StepError(`unknown action "${String(step.action)}"`);
  }
}

/** Run one step. Never throws: every failure is returned with its reason. */
export async function runStep(step: ExecutionStep, ctx: StepContext): Promise<StepOutcome> {
  try {
    await act(step, ctx);
    return { status: 'passed' };
  } catch (err) {
    const message = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return { status: 'failed', error: message };
  }
}
