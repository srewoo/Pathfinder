/**
 * Real-browser coverage of three control shapes measured on a live app that the
 * explorer never clicked — `npm run evaluate:driver`.
 *
 *  1. Row actions revealed by CSS `tr:hover` (`visibility: hidden` until hover):
 *     edit / clone / copy link / view statistics on every row.
 *  2. Sortable column headers: a plain `<th>` with `cursor: pointer`.
 *  3. A select built on a read-only, transparent `input[role=combobox]` whose
 *     clickable surface is the wrapper around it.
 *
 * jsdom computes no layout or `:hover`, so this runs in Chromium against the
 * shipped scanner (bundled by page-port) and the driver's page-side scripts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';
import { resolveExpr, hoverHostExpr } from '../../src/drivers/page-scripts';
import { MEASURE_EXPR } from '../../src/core/explorer/search-probe';
import { partitionExplorationTargets } from '../../src/core/explorer/page-scanner';
import type { InteractiveElement } from '../../src/storage/schemas';
import { snapshotPage } from './planner-ab/page-port';

const PAGE = `<!doctype html><html><head><style>
  body { margin: 0; font: 14px sans-serif }
  th.sortable { cursor: pointer } td, th { padding: 6px 10px }
  tr .actions { visibility: hidden } tr:hover .actions { visibility: visible }
  .sel { display: inline-block; position: relative; width: 160px; border: 1px solid #999; cursor: pointer; padding: 4px }
  .sel input { position: absolute; inset: 0; opacity: 0 }
  .menu { display: none } .menu.open { display: block }
  .search-sel { display: inline-block; width: 160px; border: 1px solid #999; cursor: pointer; padding: 4px }
  .search-sel input { border: 0; width: 120px; cursor: pointer }
</style></head><body><div class="render-view" role="region" tabindex="0">
  <div class="search-sel" id="owner-select"><span><input role="combobox" aria-haspopup="listbox" placeholder="All"></span></div>
  <div class="sel" id="status-select" onclick="document.querySelector('.menu').classList.add('open')">
    <input role="combobox" aria-haspopup="listbox" readonly><span>All</span>
  </div>
  <div class="menu" role="listbox"><div role="option">Active</div><div role="option">Archived</div></div>
  <table>
    <thead><tr><th class="sortable" onclick="window.__sorted='name'"><span>Name</span></th><th>Owner</th></tr></thead>
    <tbody>
      ${['Alpha', 'Beta', 'Gamma'].map((n) => `<tr><td>${n}</td><td>Dana</td><td><span class="actions">
        <button aria-label="edit" onclick="window.__edited='${n}'">✎</button>
        <button aria-label="clone">⧉</button></span></td></tr>`).join('')}
    </tbody>
  </table>
</div></body></html>`;

let browser: Browser;
let page: Page;
let cdp: CDPSession;
let elements: InteractiveElement[];

type Resolved = { ref: string; sample: { rect: { x: number; y: number; width: number; height: number }; visible: boolean; receivesEvents: boolean } } | null;
const resolve = (css: string) => page.evaluate(resolveExpr({ structural: { css } })) as Promise<Resolved>;
const center = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

async function click(x: number, y: number) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}

beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  cdp = await page.context().newCDPSession(page);
  await page.setContent(PAGE);
  elements = (await snapshotPage(page)).elements;
});

afterAll(async () => {
  await browser?.close();
});

const targetsOf = () => partitionExplorationTargets(elements, new Set()).targets;

describe('row actions revealed on hover', () => {
  it('given edit buttons hidden until row hover when scanned then every row\'s edit button is a click target', () => {
    const edits = targetsOf().filter((t) => t.ariaLabel === 'edit');
    expect(edits).toHaveLength(3);
    expect(new Set(edits.map((e) => e.selector)).size).toBe(3);
  });

  it('given a hover-revealed button when the driver hovers its row then it becomes clickable and the click lands', async () => {
    const edit = targetsOf().filter((t) => t.ariaLabel === 'edit')[1];
    const before = await resolve(edit.selector);
    expect(before!.sample.visible).toBe(false);

    const host = (await page.evaluate(hoverHostExpr(before!.ref))) as { x: number; y: number } | null;
    expect(host, 'no hover host found for a hover-revealed row control').not.toBeNull();
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: host!.x, y: host!.y });

    const after = await resolve(edit.selector);
    expect(after!.sample.visible).toBe(true);
    expect(after!.sample.receivesEvents).toBe(true);
    const p = center(after!.sample.rect);
    await click(p.x, p.y);
    expect(await page.evaluate(() => (window as unknown as { __edited?: string }).__edited)).toBe('Beta');
  });

  it('given an ordinary visible control when asked for a hover host then there is none (no needless hovering)', async () => {
    const th = await resolve('th');
    expect(await page.evaluate(hoverHostExpr(th!.ref))).toBeNull();
  });
});

describe('sortable column headers', () => {
  it('given a th with cursor:pointer when scanned then it is a click target', () => {
    expect(targetsOf().some((t) => t.tag === 'th' && (t.text ?? '').includes('Name'))).toBe(true);
  });

  it('given a th without cursor:pointer when scanned then it is not a click target', () => {
    // "Owner" has no handler; only the measured pointer cue makes a header clickable.
    expect(elements.some((t) => t.tag === 'th' && t.text === 'Owner')).toBe(false);
  });
});

describe('inherited pointer cursors do not multiply targets', () => {
  it('given a span that only inherits its wrapper\'s pointer cursor when scanned then it is not a separate target', () => {
    // The "All" label inside the select wrapper: the wrapper is the control.
    expect(targetsOf().some((t) => t.tag === 'span' && t.text === 'All')).toBe(false);
  });
});

describe('searchable select (visible, editable combobox input)', () => {
  it('given a searchable select inside a pointer wrapper when scanned then its wrapper is a click target', () => {
    expect(targetsOf().some((t) => t.role === 'combobox' && t.selector === '#owner-select')).toBe(true);
  });
});

describe('select built on a hidden combobox input', () => {
  it('given a transparent read-only combobox input when scanned then its visible wrapper is a click target', () => {
    const trigger = targetsOf().find((t) => t.role === 'combobox' && t.selector === '#status-select');
    expect(trigger, 'combobox trigger not offered as a click target').toBeDefined();
  });

  it('given the wrapper target when clicked then the listbox opens', async () => {
    const r = await resolve('#status-select');
    const p = center(r!.sample.rect);
    await click(p.x, p.y);
    expect(await page.evaluate(() => document.querySelector('.menu')!.classList.contains('open'))).toBe(true);
  });
});

describe('search probe page measure', () => {
  it('given a table with data rows when measured then it counts the rows, picks a query from the first cell, and reports no empty state', async () => {
    const m = (await page.evaluate(MEASURE_EXPR)) as { rows: number; query: string; emptyText?: string };
    expect(m.rows).toBe(3);
    expect(m.query).toBe('Alpha');
    expect(m.emptyText).toBeUndefined();
  });

  it('given a visible "No results found" message when measured then it is reported as the empty state', async () => {
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="empty">No results found</p>'));
    try {
      const m = (await page.evaluate(MEASURE_EXPR)) as { emptyText?: string };
      expect(m.emptyText).toBe('No results found');
    } finally {
      await page.evaluate(() => document.getElementById('empty')!.remove());
    }
  });
});
