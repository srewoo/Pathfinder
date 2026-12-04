/**
 * Real-browser check of same-origin iframe support — `npm run evaluate:driver`.
 *
 * jsdom has no layout, so it cannot prove the part that matters: that the
 * driver's page-side scripts resolve an element inside (nested) iframes and
 * report a click point in TOP-LEVEL viewport coordinates, which is what CDP
 * `Input.dispatchMouseEvent` needs. This drives the shipped expressions
 * (`resolveExpr`) and a real trusted click in Chromium.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import { resolveExpr } from '../../src/drivers/page-scripts';
import { snapshotPage } from './planner-ab/page-port';

/** Escape HTML for a double-quoted attribute — `&` first, or nested srcdoc decodes a level early. */
const attr = (html: string) => html.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const INNER = `<body style="margin:0"><div style="height:260px"></div>
  <button class="go" style="width:90px;height:30px"
    onclick="window.top.__clicked = (window.top.__clicked || 0) + 1">Go</button></body>`;
const OUTER = `<body style="margin:0"><div style="height:40px">outer header</div>
  <iframe id="inner" style="border:4px solid #000;padding:2px;width:300px;height:400px" srcdoc="${attr(INNER)}"></iframe></body>`;
const TOP = `<body style="margin:0">
  <div style="position:fixed;top:0;left:0;right:0;height:60px;background:#eee">top bar</div>
  <div style="height:100px"></div>
  <iframe id="outer" style="margin-left:150px;border:5px solid #000;padding:3px;width:400px;height:520px" srcdoc="${attr(OUTER)}"></iframe>
  <div id="cover" style="display:none;position:absolute;left:0;top:0;width:100%;height:2000px;background:rgba(0,0,0,.2)"></div>
</body>`;

let browser: Browser;
let page: Page;
let cdp: CDPSession;

type Resolved = { ref: string; sample: { rect: { x: number; y: number; width: number; height: number }; receivesEvents: boolean; obscuredBy?: string } } | null;
const resolve = (css: string) => page.evaluate(resolveExpr({ structural: { css } })) as Promise<Resolved>;

async function clickAt(x: number, y: number) {
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  cdp = await page.context().newCDPSession(page);
  await page.setContent(TOP);
  await page.frameLocator('#outer').frameLocator('#inner').locator('button.go').waitFor();
});

afterAll(async () => {
  await browser?.close();
});

describe('driver page scripts inside nested same-origin iframes', () => {
  it('given a frame-chained selector when resolved then a real CDP click at the reported point hits the button', async () => {
    const r = await resolve('#outer >>> #inner >>> button.go');
    expect(r, 'element not resolved through the frame chain').not.toBeNull();
    expect(r!.sample.receivesEvents).toBe(true);
    const { x, y, width, height } = r!.sample.rect;
    await clickAt(x + width / 2, y + height / 2);
    expect(await page.evaluate(() => (window as unknown as { __clicked?: number }).__clicked)).toBe(1);
  });

  it('given the reported rect when compared with the browser\'s own box then it is in top-level coordinates', async () => {
    const r = await resolve('#outer >>> #inner >>> button.go');
    const box = await page.frameLocator('#outer').frameLocator('#inner').locator('button.go').boundingBox();
    expect(Math.round(r!.sample.rect.x)).toBe(Math.round(box!.x));
    expect(Math.round(r!.sample.rect.y)).toBe(Math.round(box!.y));
  });

  it('given an overlay covering the iframe when resolved then the element is reported as not receiving events', async () => {
    await page.evaluate(() => (document.getElementById('cover')!.style.display = 'block'));
    try {
      const r = await resolve('#outer >>> #inner >>> button.go');
      expect(r!.sample.receivesEvents).toBe(false);
      expect(r!.sample.obscuredBy).toContain('cover');
    } finally {
      await page.evaluate(() => (document.getElementById('cover')!.style.display = 'none'));
    }
  });

  it('given the product scanner when the page is scanned then the iframe button is found with a selector the driver resolves', async () => {
    const snap = await snapshotPage(page);
    const go = snap.elements.find((e) => e.text === 'Go');
    expect(go, 'scanner did not report the iframe button').toBeDefined();
    expect(go!.selector).toContain(' >>> ');
    expect(await resolve(go!.selector)).not.toBeNull();
  });
});
