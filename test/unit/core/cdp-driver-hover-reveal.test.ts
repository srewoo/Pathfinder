import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The driver hovers a row before clicking an action that only `tr:hover`
 * reveals. The page-side half (finding the hover point, geometry) is proven in
 * Chromium by test/evaluation/widget-coverage.test.ts; this pins the driver's
 * sequencing: hover once, re-sample, then click — and never hover a control
 * that is already visible.
 */
const state = { hovered: false, hostPoint: { x: 11, y: 22 } as { x: number; y: number } | null };

const sample = (visible: boolean) => ({
  attached: true,
  visible,
  enabled: true,
  rect: { x: 100, y: 200, width: 40, height: 20 },
  receivesEvents: visible,
});

const evaluate = vi.fn(async (_tab: number, expr: string) => {
  const visible = state.hovered;
  if (expr.includes('__resolveLocator')) return { tier: 'structural', ref: 'pf1', sample: sample(visible) };
  if (expr.includes("closest('tr, [role=\"row\"], li')")) return visible ? null : state.hostPoint;
  if (expr.includes('scrollIntoView')) return true;
  if (expr.includes('__sampleEl')) return sample(visible);
  return null;
});
const dispatchHover = vi.fn(async () => {
  state.hovered = true;
});
const dispatchClick = vi.fn(async () => undefined);

vi.mock('../../../src/core/cdp/cdp-client', () => ({
  setResponseListener: vi.fn(),
  attach: vi.fn(),
  detach: vi.fn(),
  isAttached: vi.fn(() => true),
  dispatchClick: (...a: unknown[]) => dispatchClick(...(a as [])),
  dispatchType: vi.fn(),
  dispatchHover: (...a: unknown[]) => dispatchHover(...(a as [])),
  dispatchKeyPress: vi.fn(),
  dispatchKeyDownRaw: vi.fn(),
  dispatchKeyUpRaw: vi.fn(),
  evaluate: (...a: unknown[]) => evaluate(...(a as [number, string])),
  enableDialogAutoDismiss: vi.fn(),
  registerDialogHandler: vi.fn(),
  unregisterDialogHandler: vi.fn(),
  captureFullPageScreenshot: vi.fn(),
  getAccessibilityTree: vi.fn(),
  serializeAXTree: vi.fn(),
  CDP_MODIFIERS: { Alt: 1, Ctrl: 2, Control: 2, Meta: 4, Cmd: 4, Command: 4, Shift: 8 },
}));

const { createCdpDriver } = await import('../../../src/drivers/cdp-driver');

beforeEach(() => {
  state.hovered = false;
  state.hostPoint = { x: 11, y: 22 };
  vi.clearAllMocks();
});

const loc = { structural: { css: 'tr:nth-of-type(2) button[aria-label="edit"]' } };

describe('CDP driver — hover-revealed row actions', () => {
  it('given a target hidden until its row is hovered when clicked then the row is hovered once and the click lands', async () => {
    await createCdpDriver({ tabId: 1 }).click(loc as never, { timeoutMs: 3000 });
    expect(dispatchHover).toHaveBeenCalledTimes(1);
    expect(dispatchHover).toHaveBeenCalledWith(1, 11, 22);
    expect(dispatchClick).toHaveBeenCalledTimes(1);
    expect(dispatchHover.mock.invocationCallOrder[0]).toBeLessThan(dispatchClick.mock.invocationCallOrder[0]);
  });

  it('given a target that is already visible when clicked then no hover is dispatched', async () => {
    state.hovered = true;
    await createCdpDriver({ tabId: 1 }).click(loc as never, { timeoutMs: 3000 });
    expect(dispatchHover).not.toHaveBeenCalled();
    expect(dispatchClick).toHaveBeenCalledTimes(1);
  });

  it('given a hidden target that is not in a row when clicked then it is not hovered and fails as not actionable', async () => {
    state.hostPoint = null;
    await expect(createCdpDriver({ tabId: 1 }).click(loc as never, { timeoutMs: 400 })).rejects.toThrow();
    expect(dispatchHover).not.toHaveBeenCalled();
    expect(dispatchClick).not.toHaveBeenCalled();
  });
});
