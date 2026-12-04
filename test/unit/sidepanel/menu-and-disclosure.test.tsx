/**
 * The two shared pieces the labelled toolbars and progressive disclosure rest on.
 * Rendered with React DOM into jsdom (the project has no Testing Library); the
 * assertions are about what a keyboard and a screen reader get.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MenuButton } from '../../../src/sidepanel/components/shared/MenuButton';
import { Disclosure } from '../../../src/sidepanel/components/shared/Disclosure';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const key = (el: Element, k: string) =>
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });

function renderMenu(onHtml = vi.fn(), onDelete = vi.fn()) {
  act(() => {
    root.render(
      <MenuButton
        label="Export"
        items={[
          { id: 'html', label: 'HTML report', onSelect: onHtml },
          { id: 'off', label: 'Unavailable', onSelect: vi.fn(), disabled: true },
          { id: 'del', label: 'Delete', tone: 'danger', onSelect: onDelete },
        ]}
      />
    );
  });
  return { trigger: host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement, onHtml, onDelete };
}

describe('MenuButton', () => {
  it('given_a_closed_menu_then_the_trigger_is_labelled_and_reports_collapsed', () => {
    const { trigger } = renderMenu();
    expect(trigger.textContent).toContain('Export');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('given_a_click_then_it_opens_and_focuses_the_first_enabled_item', () => {
    const { trigger } = renderMenu();
    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.textContent).toContain('HTML report');
  });

  it('given_arrow_keys_then_focus_skips_disabled_items_and_wraps', () => {
    const { trigger } = renderMenu();
    act(() => trigger.click());
    const menu = host.querySelector('[role="menu"]') as HTMLElement;
    key(menu, 'ArrowDown');
    expect(document.activeElement?.textContent).toContain('Delete');
    key(menu, 'ArrowDown');
    expect(document.activeElement?.textContent).toContain('HTML report');
    key(menu, 'End');
    expect(document.activeElement?.textContent).toContain('Delete');
  });

  it('given_escape_then_it_closes_and_returns_focus_to_the_trigger', () => {
    const { trigger } = renderMenu();
    act(() => trigger.click());
    key(host.querySelector('[role="menu"]') as HTMLElement, 'Escape');
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('given_an_item_is_chosen_then_its_action_runs_once_and_the_menu_closes', () => {
    const { trigger, onHtml } = renderMenu();
    act(() => trigger.click());
    const item = [...host.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes('HTML')) as HTMLButtonElement;
    act(() => item.click());
    expect(onHtml).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('given_a_danger_item_then_a_separator_sets_it_apart', () => {
    const { trigger } = renderMenu();
    act(() => trigger.click());
    expect(host.querySelector('[role="separator"]')).not.toBeNull();
  });

  it('given_a_pointer_down_outside_then_it_closes', () => {
    const { trigger } = renderMenu();
    act(() => trigger.click());
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('given_icon_only_then_the_label_remains_the_accessible_name', () => {
    act(() => {
      root.render(<MenuButton label="More actions for Sign in" iconOnly items={[{ id: 'a', label: 'A', onSelect: vi.fn() }]} />);
    });
    const trigger = host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement;
    expect(trigger.getAttribute('aria-label')).toBe('More actions for Sign in');
  });
});

describe('Disclosure', () => {
  it('given_a_closed_disclosure_then_content_is_absent_and_the_hint_shows', () => {
    act(() => { root.render(<Disclosure summary="Advanced" hint="4 options"><p>secret</p></Disclosure>); });
    const button = host.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).toContain('4 options');
    expect(host.textContent).not.toContain('secret');
  });

  it('given_a_click_then_it_opens_the_controlled_region', () => {
    act(() => { root.render(<Disclosure summary="Advanced"><p>secret</p></Disclosure>); });
    const button = host.querySelector('button') as HTMLButtonElement;
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const region = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(region?.textContent).toContain('secret');
  });

  it('given_default_open_then_content_shows_immediately', () => {
    act(() => { root.render(<Disclosure summary="URL" defaultOpen><p>override</p></Disclosure>); });
    expect(host.textContent).toContain('override');
  });
});
