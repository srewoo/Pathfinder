import { describe, it, expect } from 'vitest';
import type { InteractiveElement } from '../../../src/storage/schemas';
import {
  buildElementIndex,
  serializeElementIndex,
  resolveElementIndex,
  MAX_INDEXED_ELEMENTS,
} from '../../../src/core/planner/element-index';

function el(overrides: Partial<InteractiveElement> = {}): InteractiveElement {
  return {
    selector: '#x',
    tag: 'button',
    visible: true,
    position: { x: 0, y: 0, width: 10, height: 10 },
    ...overrides,
  };
}

describe('buildElementIndex', () => {
  it('given visible elements when building then assigns contiguous indices from 1 in DOM order', () => {
    const index = buildElementIndex([el({ selector: '#a' }), el({ selector: '#b' })]);
    expect(index.map((e) => [e.index, e.selector])).toEqual([[1, '#a'], [2, '#b']]);
  });

  it('given an off-viewport element when building then keeps it (the driver scrolls to it) and marks it offscreen', () => {
    const index = buildElementIndex([el({ selector: '#below', visible: false, text: 'Legacy CRM', tag: 'a' })]);
    expect(index).toHaveLength(1);
    expect(serializeElementIndex(index)).toBe('[1] <a> "Legacy CRM" offscreen');
  });

  it('given elements without a selector when building then excludes them because they cannot be replayed', () => {
    const index = buildElementIndex([el({ selector: '' }), el({ selector: '#ok' })]);
    expect(index.map((e) => e.selector)).toEqual(['#ok']);
  });

  it('given duplicate selectors when building then keeps only the first so one index maps to one target', () => {
    const index = buildElementIndex([el({ selector: '#dup', text: 'first' }), el({ selector: '#dup', text: 'second' })]);
    expect(index).toHaveLength(1);
    expect(index[0].element.text).toBe('first');
  });

  it('given more elements than the cap when building then truncates at the cap', () => {
    const many = Array.from({ length: MAX_INDEXED_ELEMENTS + 25 }, (_, i) => el({ selector: `#e${i}` }));
    expect(buildElementIndex(many)).toHaveLength(MAX_INDEXED_ELEMENTS);
  });

  it('given an empty list when building then returns an empty index', () => {
    expect(buildElementIndex([])).toEqual([]);
  });
});

describe('serializeElementIndex', () => {
  it('given an element with rich attributes when serializing then renders a bracketed index line with its signals', () => {
    const index = buildElementIndex([
      el({ tag: 'input', type: 'text', name: 'projectName', testId: 'project-name', ariaLabel: 'Project name' }),
    ]);
    expect(serializeElementIndex(index)).toBe(
      '[1] <input> "Project name" type=text name=projectName testid=project-name'
    );
  });

  it('given a disabled element and an href when serializing then marks disabled and shows the link target', () => {
    const index = buildElementIndex([
      el({ tag: 'a', text: 'Docs', href: 'https://x.com/docs' }),
      el({ selector: '#s', text: 'Save', disabled: true }),
    ]);
    expect(serializeElementIndex(index).split('\n')).toEqual([
      '[1] <a> "Docs" href=https://x.com/docs',
      '[2] <button> "Save" disabled',
    ]);
  });

  it('given long or multi-line text when serializing then collapses whitespace and truncates to keep the prompt small', () => {
    const index = buildElementIndex([el({ text: `Hello\n\n   ${'w'.repeat(200)}` })]);
    const line = serializeElementIndex(index);
    expect(line).not.toContain('\n');
    expect(line.length).toBeLessThan(120);
  });

  it('given a label containing quotes when serializing then escapes them so the line stays unambiguous', () => {
    const index = buildElementIndex([el({ text: 'Say "hi"' })]);
    expect(serializeElementIndex(index)).toBe('[1] <button> "Say \\"hi\\""');
  });

  it('given an icon-only control when serializing then falls back to icon classes so it is still identifiable', () => {
    const index = buildElementIndex([el({ iconClasses: ['bi-trash'] })]);
    expect(serializeElementIndex(index)).toBe('[1] <button> icon=bi-trash');
  });

  it('given a form control with a label and placeholder when serializing then shows both so inputs are distinguishable', () => {
    const index = buildElementIndex([
      el({ tag: 'input', type: 'text', label: 'Name' }),
      el({ selector: '#q', tag: 'input', type: 'text', placeholder: 'Search projects' }),
    ]);
    expect(serializeElementIndex(index).split('\n')).toEqual([
      '[1] <input> "Name" type=text',
      '[2] <input> type=text placeholder="Search projects"',
    ]);
  });

  it('given a button with the default submit type when serializing then omits the type as noise', () => {
    expect(serializeElementIndex(buildElementIndex([el({ text: 'Go', type: 'submit' })]))).toBe('[1] <button> "Go"');
  });

  it('given hrefs on the same page or origin when serializing with a base URL then shortens them', () => {
    const index = buildElementIndex([
      el({ selector: '#a', tag: 'a', text: 'A', href: 'https://app.x.com/projects#settings' }),
      el({ selector: '#b', tag: 'a', text: 'B', href: 'https://app.x.com/reports?q=1' }),
      el({ selector: '#c', tag: 'a', text: 'C', href: 'https://docs.other.com/help' }),
    ]);
    expect(serializeElementIndex(index, 'https://app.x.com/projects#home').split('\n')).toEqual([
      '[1] <a> "A" href=#settings',
      '[2] <a> "B" href=/reports?q=1',
      '[3] <a> "C" href=https://docs.other.com/help',
    ]);
  });

  it('given an unlabelled control with nearby text when serializing then shows it as near=', () => {
    const index = buildElementIndex([el({ tag: 'div', role: 'switch', text: '○', nearText: 'Weekly digest' })]);
    expect(serializeElementIndex(index)).toBe('[1] <div> "○" role=switch near="Weekly digest"');
  });

  it('given an empty index when serializing then says so explicitly', () => {
    expect(serializeElementIndex([])).toBe('(no interactive elements found)');
  });
});

describe('resolveElementIndex', () => {
  const index = buildElementIndex([el({ selector: '#a' }), el({ selector: '#b' })]);

  it('given a valid index when resolving then returns the element selector', () => {
    expect(resolveElementIndex(index, 2)).toBe('#b');
  });

  it('given an out-of-range, zero, negative or fractional index when resolving then returns undefined', () => {
    for (const bad of [0, -1, 3, 1.5, Number.NaN]) {
      expect(resolveElementIndex(index, bad)).toBeUndefined();
    }
  });
});
