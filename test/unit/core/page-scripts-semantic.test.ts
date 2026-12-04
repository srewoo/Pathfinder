/**
 * Semantic resolution when one accessible name is a substring of another.
 *
 * Seen on a live app: a header search ("Search anything") precedes a table's
 * own search ("Search") in DOM order. The field locator was
 * textbox("Search") + the scanner's unique CSS, and the substring match took
 * the first hit — so every search step typed into the header box.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveExpr, countExpr } from '../../../src/drivers/page-scripts';
import type { Locator } from '../../../src/core/locator';

interface Resolved { tier: string; ref: string; css?: string }

// eslint-disable-next-line no-eval
const run = <T>(expr: string): T => (0, eval)(expr) as T;

function resolvedEl(loc: Locator): Element | null {
  const res = run<Resolved | null>(resolveExpr(loc));
  return res ? document.querySelector(`[data-pf-ref="${res.ref}"]`) : null;
}

const original = document.elementsFromPoint;
beforeEach(() => {
  // jsdom has no layout or hit-testing; sampling only needs the call to exist.
  document.elementsFromPoint = () => [];
  document.body.innerHTML = `
    <header><input id="global" type="text" placeholder="Search anything"></header>
    <main>
      <input class="rooms-search" type="text" placeholder="Search">
      <input class="other" type="text" placeholder="Search teams">
    </main>`;
});
afterEach(() => {
  document.elementsFromPoint = original;
});

const textbox = (name: string, css?: string, exact?: boolean): Locator => ({
  semantic: { role: 'textbox', name, ...(exact !== undefined ? { exact } : {}) },
  ...(css ? { structural: { css } } : {}),
  preferredTier: 'semantic',
});

describe('semantic locator resolution with overlapping names', () => {
  it('given a header "Search anything" before a table "Search" when resolving textbox("Search") then the exact-name field wins', () => {
    expect(resolvedEl(textbox('Search'))?.className).toBe('rooms-search');
  });

  it('given the same layout when resolving with the scanner CSS then the table field is chosen', () => {
    expect(resolvedEl(textbox('Search', 'input.rooms-search'))?.className).toBe('rooms-search');
  });

  it('given only substring matches when the structural CSS points at one of them then that one is chosen', () => {
    document.querySelector('.rooms-search')!.remove();
    expect(resolvedEl(textbox('Search', 'input.other'))?.className).toBe('other');
  });

  it('given only substring matches and no structural CSS when resolving then the first in DOM order is kept', () => {
    document.querySelector('.rooms-search')!.remove();
    expect(resolvedEl(textbox('Search'))?.id).toBe('global');
  });

  it('given an unambiguous name when the structural CSS points elsewhere then the name wins', () => {
    expect(resolvedEl(textbox('Search anything', 'input.rooms-search'))?.id).toBe('global');
  });

  it('given exact=true when no field has exactly that name then structural CSS is the fallback', () => {
    expect(resolvedEl(textbox('Search t', 'input.other', true))?.className).toBe('other');
  });

  it('given an exact-name match when counting then substring matches are not counted', () => {
    expect(run<number>(countExpr(textbox('Search')))).toBe(1);
  });

  it('given only substring matches when counting then all of them are counted', () => {
    document.querySelector('.rooms-search')!.remove();
    expect(run<number>(countExpr(textbox('Search')))).toBe(2);
  });
});
