import { describe, it, expect, beforeEach } from 'vitest';
import { DEEP_QUERY } from '../../../src/drivers/page-scripts';

/**
 * The driver's page-side lookup. Elements inside same-origin iframes were
 * scanned (the DOM walker enters them) but could never be resolved, because
 * every lookup searched the top document only.
 */
type Deep = { q: (root: Document, sel: string) => Element | null; all: (root: Document, sel: string) => Element[] };
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const deep = new Function(`${DEEP_QUERY}; return { q: __deepQuery, all: (r, s) => __deepQueryAll(r, s, []) };`)() as Deep;

let inner: Document;
beforeEach(() => {
  document.body.innerHTML = '<button class="go">Top</button><iframe id="editor"></iframe>';
  inner = (document.getElementById('editor') as HTMLIFrameElement).contentDocument!;
  inner.body.innerHTML = '<button class="go">Inner</button><button id="only-inner">X</button>';
});

describe('__deepQuery across same-origin iframes', () => {
  it('given a frame-chained selector when querying then it resolves inside that frame, not the top match', () => {
    expect(deep.q(document, '#editor >>> button.go')?.textContent).toBe('Inner');
  });

  it('given a plain selector that exists only inside a frame when querying then it is found', () => {
    expect(deep.q(document, '#only-inner')?.textContent).toBe('X');
  });

  it('given a plain selector present at top and in a frame when querying then the top match wins', () => {
    expect(deep.q(document, 'button.go')?.textContent).toBe('Top');
  });

  it('given a frame chain whose frame does not exist when querying then nothing is returned', () => {
    expect(deep.q(document, '#missing >>> button.go')).toBeNull();
  });

  it('given querySelectorAll semantics when collecting then elements in frames are included', () => {
    expect(deep.all(document, 'button.go').map((e) => e.textContent)).toEqual(['Top', 'Inner']);
  });
});
