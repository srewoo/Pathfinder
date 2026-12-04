/**
 * Playwright stand-ins for the two ports the interactive planner talks to:
 * the content-script snapshot and the CDP step executor.
 *
 * The snapshot runs the product's OWN scanner (element-detector + dom-compress),
 * bundled and evaluated in the page, so the planner sees exactly what it would
 * see in the extension. Step execution is a harness runner with querySelector
 * semantics — Playwright-only selector syntax is rejected, as the product's
 * driver would reject it. Both modes share this runner, so it cannot favour one.
 */
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { Page } from 'playwright';
import type { ExecutionStep, PageSnapshot } from '../../../src/storage/schemas';

const ROOT = resolve(__dirname, '../../..');
const ACTION_TIMEOUT_MS = 3000;
const SETTLE_MS = 150;

/** Session-ending controls. The product assumes a logged-in user; never end the session. */
const SESSION_ENDING = /\b(log ?out|sign ?out|log ?off)\b/i;

let scannerSource: string | undefined;

async function scanner(): Promise<string> {
  if (scannerSource) return scannerSource;
  const out = await build({
    stdin: {
      contents: `
        import { detectInteractiveElements } from './src/content/element-detector';
        import { compressDOM, serializeCompressedDOM } from './src/utils/dom-compress';
        (window as any).__pfScan = () => ({
          elements: detectInteractiveElements(),
          domCompressed: serializeCompressedDOM(compressDOM(document)),
        });`,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false,
  });
  scannerSource = out.outputFiles[0].text;
  return scannerSource;
}

export async function snapshotPage(page: Page): Promise<PageSnapshot> {
  const src = await scanner();
  // evaluate() rather than addScriptTag(): works on pages whose CSP blocks inline scripts.
  const scan = await page.evaluate(`(() => { if (!window.__pfScan) { ${src} } return window.__pfScan(); })()`) as
    Pick<PageSnapshot, 'elements' | 'domCompressed'>;
  return { url: page.url(), title: await page.title(), ...scan, capturedAt: new Date().toISOString() };
}

export interface StepOutcome {
  success: boolean;
  error?: string;
}

/** Validate like document.querySelector: invalid CSS throws, a miss returns false. */
async function queryable(page: Page, selector: string): Promise<string | undefined> {
  const err = await page.evaluate((sel) => {
    try {
      const el = document.querySelector(sel);
      if (!el) return 'no element matches';
      const label = `${el.textContent ?? ''} ${el.getAttribute('href') ?? ''} ${el.getAttribute('aria-label') ?? ''}`;
      return label;
    } catch (e) {
      return `invalid selector: ${(e as Error).message}`;
    }
  }, selector);
  if (err === 'no element matches' || err.startsWith('invalid selector')) return err;
  if (SESSION_ENDING.test(err)) return 'blocked: control would end the logged-in session';
  return undefined;
}

export async function runStep(page: Page, step: ExecutionStep): Promise<StepOutcome> {
  try {
    const sel = step.selector;
    const needsElement = !['navigate', 'wait', 'press_key', 'scroll'].includes(step.action) &&
      !(step.action === 'assert' && step.assertType === 'url');
    if (needsElement) {
      if (!sel) return { success: false, error: `${step.action} needs a selector` };
      const problem = await queryable(page, sel);
      if (problem) return { success: false, error: problem };
    }
    const loc = sel ? page.locator(`css=${sel}`).first() : undefined;
    const t = { timeout: ACTION_TIMEOUT_MS };

    switch (step.action) {
      case 'click': await loc!.click(t); break;
      case 'double_click': await loc!.dblclick(t); break;
      case 'hover': await loc!.hover(t); break;
      case 'type': await loc!.fill(step.value ?? '', t); break;
      case 'clear': await loc!.fill('', t); break;
      case 'check': await loc!.check(t); break;
      case 'uncheck': await loc!.uncheck(t); break;
      case 'select': {
        const v = step.value ?? '';
        await loc!.selectOption([{ value: v }], t).catch(() => loc!.selectOption([{ label: v }], t));
        break;
      }
      case 'press_key':
        if (loc) await loc.press(step.key ?? step.value ?? 'Enter', t);
        else await page.keyboard.press(step.key ?? step.value ?? 'Enter');
        break;
      case 'navigate':
        await page.goto(new URL(step.value ?? '', page.url()).toString(), t);
        break;
      case 'wait':
        if (loc) await loc.waitFor({ state: 'visible', ...t });
        else await page.waitForTimeout(Math.min(Number(step.value) || 500, 2000));
        break;
      case 'scroll': break;
      case 'assert': return await runAssert(page, step);
      default: return { success: false, error: `unsupported action ${step.action}` };
    }
    await page.waitForTimeout(SETTLE_MS);
    return { success: true };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message.split('\n')[0] : String(err) };
  }
}

async function runAssert(page: Page, step: ExecutionStep): Promise<StepOutcome> {
  const expected = step.assertExpected ?? '';
  if (step.assertType === 'url') {
    return page.url().includes(expected) ? { success: true } : { success: false, error: `url ${page.url()} lacks ${expected}` };
  }
  const loc = page.locator(`css=${step.selector}`).first();
  if (step.assertType === 'text') {
    const text = (await loc.textContent({ timeout: ACTION_TIMEOUT_MS })) ?? '';
    return text.includes(expected) ? { success: true } : { success: false, error: `text "${text.slice(0, 60)}" lacks "${expected}"` };
  }
  if (step.assertType === 'visible') {
    await loc.waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS });
    return { success: true };
  }
  return (await loc.count()) > 0 ? { success: true } : { success: false, error: 'element absent' };
}
