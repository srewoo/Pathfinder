import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface MenuItem {
  id: string;
  label: string;
  /** One short line under the label: what the item produces or does. */
  description?: string;
  icon?: React.ElementType;
  onSelect: () => void;
  /** `danger` sets a destructive item apart in the bad colour. */
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

interface MenuButtonProps {
  label: string;
  icon?: React.ElementType;
  items: ReadonlyArray<MenuItem>;
  /** Which edge the menu aligns to; `end` keeps it inside a right-hand toolbar. */
  align?: 'start' | 'end';
  /** Hide the visible label (icon-only trigger). The label stays the accessible name. */
  iconOnly?: boolean;
  className?: string;
}

/**
 * A labelled trigger that opens a list of labelled actions.
 *
 * Replaces rows of bare icons: every action gets its words back without
 * crowding a 360px panel. WAI-ARIA menu button pattern: the trigger reports its
 * state, arrows move between items, Escape closes and returns focus, and a click
 * outside closes it.
 */
export function MenuButton({ label, icon: Icon, items, align = 'end', iconOnly = false, className = '' }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  useEffect(() => {
    if (open) itemRefs.current.find((el) => el && !el.disabled)?.focus();
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    const enabled = itemRefs.current.filter((el): el is HTMLButtonElement => Boolean(el && !el.disabled));
    const at = enabled.indexOf(document.activeElement as HTMLButtonElement);
    const move: Record<string, number | undefined> = {
      ArrowDown: (at + 1) % enabled.length,
      ArrowUp: (at - 1 + enabled.length) % enabled.length,
      Home: 0,
      End: enabled.length - 1,
    };
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(event.key === 'Escape');
      return;
    }
    const next = move[event.key];
    if (next === undefined || enabled.length === 0) return;
    event.preventDefault();
    enabled[next]?.focus();
  };

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => setOpen((v) => !v)}
        className={[
          'inline-flex items-center gap-1.5 h-8 rounded border text-xs font-medium transition-colors whitespace-nowrap',
          iconOnly ? 'w-8 justify-center' : 'px-2.5',
          open
            ? 'bg-surface-3 border-border-light text-text-primary'
            : 'bg-surface-2 border-border-light text-text-primary hover:bg-surface-3 active:bg-surface-3',
        ].join(' ')}
      >
        {Icon && <Icon size={14} aria-hidden="true" />}
        {!iconOnly && label}
        {!iconOnly && <ChevronDown size={14} aria-hidden="true" className="text-text-muted" />}
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className={[
            'absolute top-full mt-1 z-[300] w-64 py-1 rounded-lg border border-border-light bg-surface-1',
            align === 'end' ? 'right-0' : 'left-0',
          ].join(' ')}
        >
          {items.map((item, index) => {
            const ItemIcon = item.icon;
            const danger = item.tone === 'danger';
            return (
              <React.Fragment key={item.id}>
                {/* A destructive item is set apart from the rest by a rule, not just a colour. */}
                {danger && index > 0 && <div role="separator" className="my-1 border-t border-border" />}
                <button
                  ref={(el) => { itemRefs.current[index] = el; }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onClick={() => {
                    close(true);
                    item.onSelect();
                  }}
                  className={[
                    'w-full flex items-start gap-2.5 px-3 py-2 text-left transition-colors',
                    'hover:bg-surface-3 focus-visible:bg-surface-3 active:bg-surface-3',
                    'disabled:opacity-50 disabled:cursor-not-allowed',
                  ].join(' ')}
                >
                  {ItemIcon && (
                    <ItemIcon
                      size={14}
                      aria-hidden="true"
                      className={`flex-shrink-0 mt-0.5 ${danger ? 'text-error-text' : 'text-text-muted'}`}
                    />
                  )}
                  <span className="min-w-0">
                    <span className={`block text-xs font-medium ${danger ? 'text-error-text' : 'text-text-primary'}`}>
                      {item.label}
                    </span>
                    {item.description && (
                      <span className="block text-2xs text-text-muted mt-0.5">{item.description}</span>
                    )}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
