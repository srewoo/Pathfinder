import { describe, it, expect } from 'vitest';
import { selectExplorationTargets, partitionExplorationTargets } from '../../../src/core/explorer/page-scanner';
import type { InteractiveElement } from '../../../src/storage/schemas';

const el = (partial: Partial<InteractiveElement>): InteractiveElement =>
  ({ selector: 'x', tag: 'button', visible: true, ...partial } as unknown as InteractiveElement);

describe('selectExplorationTargets — off-viewport coverage', () => {
  it('given an off-viewport clickable element when selecting then it IS included as a target', () => {
    const targets = selectExplorationTargets(
      [el({ selector: '#below-fold', tag: 'button', text: 'Load more', visible: false })],
      new Set(),
    );
    expect(targets.map((t) => t.selector)).toContain('#below-fold');
  });

  it('given a mix when selecting then in-viewport elements are clicked before off-viewport ones', () => {
    const targets = selectExplorationTargets(
      [
        el({ selector: '#offscreen', tag: 'button', text: 'B', visible: false }),
        el({ selector: '#onscreen', tag: 'button', text: 'A', visible: true }),
      ],
      new Set(),
    );
    expect(targets[0].selector).toBe('#onscreen');
    expect(targets[1].selector).toBe('#offscreen');
  });

  it('given a div-based clickable (role=button synthesised by the detector) then it is a target', () => {
    const targets = selectExplorationTargets(
      [el({ selector: '.card', tag: 'div', role: 'button', text: 'Open card', visible: true })],
      new Set(),
    );
    expect(targets.map((t) => t.selector)).toContain('.card');
  });

  it('given navigation links and buttons then nav is prioritised first', () => {
    const targets = selectExplorationTargets(
      [
        el({ selector: '#btn', tag: 'button', text: 'Do' }),
        el({ selector: '#link', tag: 'a', text: 'Go' }),
      ],
      new Set(),
    );
    expect(targets[0].selector).toBe('#link');
  });

  it('given a dangerous action by default then it is excluded', () => {
    const targets = selectExplorationTargets(
      [el({ selector: '#del', tag: 'button', text: 'Delete account' })],
      new Set(),
    );
    expect(targets).toHaveLength(0);
  });

  it('given includeDangerous then dangerous actions are included', () => {
    const targets = selectExplorationTargets(
      [el({ selector: '#del', tag: 'button', text: 'Delete account' })],
      new Set(),
      { includeDangerous: true },
    );
    expect(targets.map((t) => t.selector)).toContain('#del');
  });

  it('given already-visited or disabled elements then they are excluded', () => {
    const targets = selectExplorationTargets(
      [
        el({ selector: '#seen', tag: 'button', text: 'Seen' }),
        el({ selector: '#disabled', tag: 'button', text: 'Off', disabled: true }),
      ],
      new Set(['#seen']),
    );
    expect(targets).toHaveLength(0);
  });

  it('given more candidates than maxTargets then the result is capped', () => {
    const many = Array.from({ length: 150 }, (_, i) => el({ selector: `#b${i}`, tag: 'button', text: `B${i}` }));
    expect(selectExplorationTargets(many, new Set(), { maxTargets: 100 })).toHaveLength(100);
  });
});

/**
 * Radios and switches outside tables (a "Teams / Individuals" view switch) were
 * never clicked in read-only runs, out of caution that settings toggles save
 * on change. In a read-only run that save is refused at the network, so the
 * click is harmless — and it is the only way to reach the other view.
 */
describe('state toggles outside data regions', () => {
  const radio = (selector: string, inDataRegion = false) =>
    ({ selector, tag: 'input', type: 'radio', visible: true, inDataRegion, position: { x: 0, y: 0, width: 1, height: 1 } }) as never;
  const switchEl = { selector: '#sw', tag: 'div', role: 'switch', visible: true, position: { x: 0, y: 0, width: 1, height: 1 } } as never;

  it('given includeStateToggles when partitioning then radios and switches outside tables become targets', () => {
    const p = partitionExplorationTargets([radio('#teams'), radio('#individuals'), switchEl], new Set(), { includeStateToggles: true });
    expect(p.targets.map((t) => t.selector).sort()).toEqual(['#individuals', '#sw', '#teams']);
  });

  it('given includeStateToggles when partitioning then row checkboxes stay with the selection probe, not the click loop', () => {
    const p = partitionExplorationTargets([radio('#row', true)], new Set(), { includeStateToggles: true });
    expect(p.targets).toEqual([]);
  });

  it('given the default (writes enabled or option off) when partitioning then toggles are not click targets', () => {
    expect(partitionExplorationTargets([radio('#teams'), switchEl], new Set()).targets).toEqual([]);
  });
});
