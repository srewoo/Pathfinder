/**
 * generateSelector must return a selector that matches exactly the element it
 * was generated for. A selector shared by many elements (every row's edit
 * button reading `button.jss42`) made the scanner's dedup keep one row and drop
 * the rest, and made any plan built on it act on the wrong row.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { generateSelector } from '../../../src/content/element-detector';

function uniqueFor(el: Element): void {
  const sel = generateSelector(el);
  const matches = document.querySelectorAll(sel);
  expect(matches.length, `"${sel}" should match exactly one element`).toBe(1);
  expect(matches[0]).toBe(el);
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('generateSelector uniqueness', () => {
  it('given repeated row buttons sharing a class when generating then each row gets its own selector', () => {
    document.body.innerHTML = `<table><tbody>
      ${[1, 2, 3].map((i) => `<tr><td><a href="#p${i}">P${i}</a></td><td>
        <button class="jss42 sc-ic-7l">edit</button><button class="jss42 sc-ic-7l">archive</button></td></tr>`).join('')}
    </tbody></table>`;
    document.querySelectorAll('button').forEach(uniqueFor);
  });

  it('given several explicit submit buttons when generating then they are not collapsed onto button[type=submit]', () => {
    document.body.innerHTML = `<form><button type="submit">A</button></form><form><button type="submit">B</button></form>`;
    document.querySelectorAll('button').forEach(uniqueFor);
  });

  it('given duplicate aria-labels when generating then each element is still uniquely addressed', () => {
    document.body.innerHTML = `<ul><li><button aria-label="Remove">x</button></li><li><button aria-label="Remove">x</button></li></ul>`;
    document.querySelectorAll('button').forEach(uniqueFor);
  });

  it('given label-wrapped inputs with no attributes when generating then each input is uniquely addressed', () => {
    document.body.innerHTML = `<div class="Modal_panel__c3d4"><label>Name <input></label><label>Desc <input></label></div>`;
    document.querySelectorAll('input').forEach(uniqueFor);
  });

  it('given an element that is already unique when generating then the stable selector is kept unchanged', () => {
    document.body.innerHTML = `<button id="save">Save</button><button data-testid="cancel">Cancel</button><a href="#home">Home</a>`;
    expect(generateSelector(document.querySelector('#save')!)).toBe('#save');
    expect(generateSelector(document.querySelector('[data-testid="cancel"]')!)).toBe('[data-testid="cancel"]');
    expect(generateSelector(document.querySelector('a')!)).toBe('a[href="\\#home"]');
  });

  it('given a duplicated id when generating then it falls back to a selector unique to the element', () => {
    document.body.innerHTML = `<section><button id="dup">1</button></section><section><button id="dup">2</button></section>`;
    document.querySelectorAll('button').forEach(uniqueFor);
  });
});

describe('nearTextOf (naming unlabelled controls)', () => {
  it('given a switch with a glyph and a sibling caption when named then it takes the caption', async () => {
    const { nearTextOf } = await import('../../../src/content/element-detector');
    document.body.innerHTML = `<div><span>Weekly digest</span> <div role="switch" id="sw">○</div></div>`;
    expect(nearTextOf(document.getElementById('sw')!)).toBe('Weekly digest');
  });

  it('given an icon button in a table row when named then it climbs to the row text', async () => {
    const { nearTextOf } = await import('../../../src/content/element-detector');
    document.body.innerHTML = `<table><tr><td><a>Beta Portal</a></td><td>Sam Lee</td><td><button id="b">✎</button><button>⌫</button></td></tr></table>`;
    expect(nearTextOf(document.getElementById('b')!)).toBe('Beta Portal Sam Lee');
  });

  it('given a control that already has readable text when named then nothing is added', async () => {
    const { nearTextOf } = await import('../../../src/content/element-detector');
    document.body.innerHTML = `<div><span>Ignored</span><button id="b">Save</button></div>`;
    expect(nearTextOf(document.getElementById('b')!)).toBeUndefined();
  });

  it('given an aria-labelled icon button when named then nothing is added', async () => {
    const { nearTextOf } = await import('../../../src/content/element-detector');
    document.body.innerHTML = `<div><span>Row</span><button id="b" aria-label="Edit">✎</button></div>`;
    expect(nearTextOf(document.getElementById('b')!)).toBeUndefined();
  });
});

describe('generateSelector inside same-origin iframes', () => {
  function frameWith(html: string, attrs = 'id="editor"'): Document {
    document.body.innerHTML = `<div><iframe ${attrs}></iframe></div>`;
    const doc = (document.querySelector('iframe') as HTMLIFrameElement).contentDocument!;
    doc.body.innerHTML = html;
    return doc;
  }

  it('given an element inside an iframe when generating then the selector names the frame then the element', () => {
    const doc = frameWith('<button class="save-btn">Save</button>');
    expect(generateSelector(doc.querySelector('button')!)).toBe('#editor >>> button.save-btn');
  });

  it('given an element in the top document when generating then there is no frame prefix', () => {
    document.body.innerHTML = '<button class="save-btn">Save</button>';
    expect(generateSelector(document.querySelector('button')!)).toBe('button.save-btn');
  });

  it('given two iframes with identical content when generating then each element is addressed through its own frame', () => {
    document.body.innerHTML = '<iframe></iframe><iframe></iframe>';
    const frames = [...document.querySelectorAll('iframe')] as HTMLIFrameElement[];
    frames.forEach((f) => (f.contentDocument!.body.innerHTML = '<button class="go">Go</button>'));
    const sels = frames.map((f) => generateSelector(f.contentDocument!.querySelector('button')!));
    expect(new Set(sels).size).toBe(2);
    for (const s of sels) expect(s).toContain(' >>> button.go');
  });
});
