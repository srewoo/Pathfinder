/**
 * Runs a model-generated plan on the jsdom driver.
 *
 * The product's step runner (`src/drivers/step-runner.ts`) is bound to the CDP
 * driver and evaluates assertions with page-side scripts that read layout, which
 * jsdom does not have — `getBoundingClientRect` is all zeros, so every `visible`
 * assertion would fail on every variant. This file therefore re-expresses the
 * same step semantics over the `Driver` port, and asserts through the driver's
 * own `sample()` (attribute-based visibility) instead.
 *
 * It is a harness, not the product's executor. What it shares with the product is
 * the plan *format* and the actionability engine inside `JsdomDriver`; what it
 * does not share is the CDP dispatch and the assertion scripts. The README says so.
 */
import type { ExecutionStep } from '../../src/storage/schemas';
import { fromCss } from '../../src/core/locator';
import type { JsdomDriver } from './jsdom-driver';
import type { VariantRun } from './live-model-scoring';

const DEFAULT_ASSERT_MS = 2000;
const MAX_STEP_MS = 4000;
const POLL_MS = 40;

/** A step that did not do what the plan said — as opposed to a failed assertion. */
class StepError extends Error {}

/** An assertion that evaluated and was false. */
class AssertionFailed extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function budget(step: ExecutionStep, fallback: number): number {
  return Math.min(step.timeout ?? fallback, MAX_STEP_MS);
}

/**
 * A real browser follows a clicked link; jsdom does not navigate. The harness
 * does it, so a plan that clicks "Continue" reaches the next page the way it
 * would for a user.
 */
async function linkTarget(driver: JsdomDriver, css: string): Promise<string | null> {
  const href = await driver.evaluate<string | null>(
    `(function(){var e=document.querySelector(${JSON.stringify(css)});` +
      `var a=e&&e.closest&&e.closest('a[href]');return a?a.getAttribute('href'):null})()`
  );
  return href && !href.startsWith('#') && !href.startsWith('javascript:') ? href : null;
}

async function click(driver: JsdomDriver, step: ExecutionStep): Promise<void> {
  const css = need(step);
  const href = await linkTarget(driver, css).catch(() => null);
  await driver.click(fromCss(css), { timeoutMs: budget(step, MAX_STEP_MS) });
  if (href) await driver.navigate(href);
}

function need(step: ExecutionStep): string {
  if (!step.selector) throw new StepError(`"${step.action}" has no selector`);
  return step.selector;
}

async function perform(driver: JsdomDriver, step: ExecutionStep): Promise<void> {
  const opts = { timeoutMs: budget(step, MAX_STEP_MS) };
  switch (step.action) {
    case 'navigate':
      if (!step.value) throw new StepError('navigate has no URL');
      await driver.navigate(step.value);
      return;
    case 'click':
    case 'double_click':
      await click(driver, step);
      return;
    case 'type':
      await driver.type(fromCss(need(step)), step.value ?? '', opts);
      return;
    case 'clear':
      await driver.clear(fromCss(need(step)), opts);
      return;
    case 'hover':
      await driver.hover(fromCss(need(step)), opts);
      return;
    case 'check':
    case 'uncheck':
      await driver.setChecked(fromCss(need(step)), step.action === 'check', opts);
      return;
    case 'select':
      await driver.selectOption(fromCss(need(step)), step.value ?? '', opts);
      return;
    case 'press_key':
      await driver.pressKey(step.key ?? step.value ?? 'Enter', step.selector ? fromCss(step.selector) : undefined);
      return;
    case 'wait':
      // With a selector: wait for it to be visible. Without: a bounded sleep, so
      // a model that waits for a timer (the session scenario) behaves as it would.
      if (step.selector) {
        await driver.waitFor(fromCss(step.selector), { ...opts, checks: ['attached', 'visible'] });
      } else {
        await sleep(Math.min(Number(step.value ?? step.timeout ?? 500) || 500, MAX_STEP_MS));
      }
      return;
    case 'scroll':
    case 'dismiss_dialog':
      return; // No viewport, and jsdom dialogs never block: nothing to do.
    default:
      throw new StepError(`action "${step.action}" is not supported by this harness`);
  }
}

// ── Assertions ──────────────────────────────────────────────────────────────

/**
 * Sentinel for "the element this assertion reads never appeared".
 *
 * Reading text or a value from an element that is not there is a selector the
 * model invented, which is a step that cannot run — not a claim the working app
 * contradicted. Keeping it apart from a false assertion stops a hallucinated
 * selector from being scored as a false positive.
 */
const NOT_FOUND = 'element not found';

const lc = (s: string | null | undefined) => (s ?? '').toLowerCase();

/** `"[METHOD] urlSubstring [status]"` as the planning prompt defines it. */
function parseApiSpec(spec: string): { method?: string; url: string; status?: string } {
  const parts = spec.trim().split(/\s+/);
  const method = /^[A-Z]+$/.test(parts[0] ?? '') && parts.length > 1 ? parts.shift() : undefined;
  const last = parts[parts.length - 1] ?? '';
  const status = parts.length > 1 && /^([1-5]\d\d|[1-5]xx)$/i.test(last) ? parts.pop() : undefined;
  return { method, url: parts.join(' '), status };
}

function statusMatches(actual: number, want: string): boolean {
  return /xx$/i.test(want) ? Math.floor(actual / 100) === Number(want[0]) : actual === Number(want);
}

/** One evaluation of an assertion. Returns null when it holds, else why not. */
async function evaluateOnce(driver: JsdomDriver, step: ExecutionStep): Promise<string | null> {
  const expected = step.assertExpected ?? '';
  const type = step.assertType ?? 'visible';

  if (type.startsWith('api_')) {
    const spec = parseApiSpec(expected);
    const hits = driver
      .recordedRequests()
      .filter((r) => (!spec.method || r.method.toUpperCase() === spec.method) && r.url.includes(spec.url));
    if (type === 'api_called') return hits.length ? null : `no request matched "${expected}"`;
    if (type === 'api_not_called') return hits.length ? `a request matched "${expected}"` : null;
    const ok = hits.some((h) => (spec.status ? statusMatches(h.status, spec.status) : true));
    return ok ? null : `no request matched "${expected}" with that status`;
  }
  if (type === 'url') {
    const url = await driver.currentUrl();
    return url.includes(expected) ? null : `url ${url} does not include "${expected}"`;
  }

  const locator = fromCss(need(step));
  const handle = await driver.resolve(locator);
  const visible = handle ? (await driver.sample(handle)).visible : false;
  if (type === 'exists') return handle ? null : 'element not in the DOM';
  if (type === 'not_exists') return handle ? 'element is present' : null;
  if (type === 'visible') return visible ? null : 'element not visible';
  if (type === 'not_visible') return visible ? 'element is visible' : null;
  if (type === 'count' || type === 'exact_count') {
    const n = await driver.count(locator);
    const want = Number(expected);
    const holds = type === 'count' ? n >= want : n === want;
    return holds ? null : `found ${n}, expected ${type === 'count' ? 'at least ' : ''}${want}`;
  }
  if (!handle) return NOT_FOUND;
  return evaluateOnElement(driver, step, type, expected);
}

async function evaluateOnElement(
  driver: JsdomDriver,
  step: ExecutionStep,
  type: string,
  expected: string
): Promise<string | null> {
  const locator = fromCss(need(step));
  const quick = { timeoutMs: 100, checks: ['attached'] as const };
  if (type === 'text' || type === 'not_text') {
    const text = await driver.readText(locator, quick);
    const has = lc(text).includes(lc(expected));
    if (type === 'text') return has ? null : `text was "${text}"`;
    return has ? `text contained "${expected}"` : null;
  }
  if (type === 'value') {
    const v = await driver.readValue(locator, quick);
    return v === expected ? null : `value was "${v}"`;
  }
  if (type === 'attribute') {
    const a = await driver.readAttribute(locator, step.attribute ?? '', quick);
    return lc(a).includes(lc(expected)) ? null : `attribute was "${a ?? ''}"`;
  }
  if (type === 'enabled' || type === 'disabled') {
    const handle = await driver.resolve(locator);
    const enabled = handle ? (await driver.sample(handle)).enabled : false;
    return enabled === (type === 'enabled') ? null : `element was ${enabled ? 'enabled' : 'disabled'}`;
  }
  throw new StepError(`assert type "${type}" is not supported by this harness`);
}

/** Poll, because an assertion is a question about a state the page may still be reaching. */
async function assertStep(driver: JsdomDriver, step: ExecutionStep): Promise<void> {
  const deadline = Date.now() + budget(step, DEFAULT_ASSERT_MS);
  let why: string | null = 'never evaluated';
  for (;;) {
    why = await evaluateOnce(driver, step);
    if (why === null) return;
    if (Date.now() >= deadline) {
      throw why === NOT_FOUND ? new StepError(`${NOT_FOUND}: ${step.selector}`) : new AssertionFailed(why);
    }
    await sleep(POLL_MS);
  }
}

/**
 * Run a plan top to bottom, stopping at the first failure.
 *
 * Never throws: the driver is the caller's to close, and a thrown error would
 * lose which step failed and why.
 */
export async function runPlan(driver: JsdomDriver, steps: readonly ExecutionStep[]): Promise<VariantRun> {
  for (const step of steps) {
    try {
      if (step.action === 'assert') await assertStep(driver, step);
      else await perform(driver, step);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        passed: false,
        failure: {
          kind: err instanceof AssertionFailed ? 'assertion' : 'execution',
          stepOrder: step.order,
          message,
        },
      };
    }
  }
  return { passed: true };
}
