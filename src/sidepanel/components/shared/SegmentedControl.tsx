import React, { useRef } from 'react';

/**
 * One segmented control, replacing nine hand-rolled copies.
 *
 * The pattern appeared in `TabNav`, `AnalysisPanel`, `ResultsPanel`,
 * `ExplorerControls` (×2), `SettingsPanel` (×3) and `OneLineTestRunner` (×3) — each
 * with its own padding, radius and active treatment. Four different "active" styles
 * were in use — a solid fill with a shadow, a solid fill with a border, a 10% tint
 * with violet text, and an underline with a 5% wash — so the same interaction looked
 * like a different component depending on which tab you were on.
 *
 * It also fixes an accessibility gap none of the copies had: the two that are real
 * tab strips had no `role`, no `aria-selected` and no keyboard navigation, so the
 * panel's primary navigation was mouse-only. Arrow keys, Home and End work here.
 *
 * `variant="underline"` keeps the top-level nav's visual identity — a full-bleed row
 * of pills would read as a toolbar rather than as navigation.
 */
export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ElementType;
  /** Tooltip; falls back to the label. */
  title?: string;
  disabled?: boolean;
  /**
   * A count shown beside the label.
   *
   * `undefined` means "not counted", which is not the same as zero and renders
   * as nothing rather than as a `0` badge. `emphasis` marks a count that needs
   * attention — rendered with a shape and a tooltip as well as a colour, so it
   * is not readable by colour alone.
   */
  badge?: { count: number; emphasis?: boolean; title?: string };
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  /** `pill` for in-panel switches, `underline` for the top-level tab bar. */
  variant?: 'pill' | 'underline';
  size?: 'sm' | 'md';
  /** Stack icon above label. Default for `underline`. */
  stacked?: boolean;
  /** Accessible name for the group. */
  label?: string;
  className?: string;
}

// App density: 32px segments, 40px top-level tabs.
const sizeClasses = {
  sm: 'text-2xs h-8 px-2 gap-1',
  md: 'text-xs h-10 px-2 gap-1',
} as const;

const iconSize = { sm: 12, md: 14 } as const;

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  variant = 'pill',
  size = 'sm',
  stacked,
  label,
  className = '',
}: SegmentedControlProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const isStacked = stacked ?? variant === 'underline';

  /** Roving focus: arrows move between segments, wrapping at the ends. */
  const onKeyDown = (event: React.KeyboardEvent, index: number): void => {
    const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
    if (enabled.length === 0) return;
    const at = enabled.indexOf(index);
    let next: number | undefined;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = enabled[(at + 1) % enabled.length];
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (event.key === 'Home') next = enabled[0];
    else if (event.key === 'End') next = enabled[enabled.length - 1];
    if (next === undefined) return;
    event.preventDefault();
    onChange(options[next].id);
    refs.current[next]?.focus();
  };

  const container =
    variant === 'underline'
      ? // Scrolls rather than clips when five tabs and their counts outgrow a
        // narrow panel.
        'flex border-b border-border flex-shrink-0 bg-surface overflow-x-auto scrollbar-thin'
      : 'flex gap-0.5 p-0.5 rounded bg-surface-3 border border-border';

  return (
    <div role="tablist" aria-label={label} aria-orientation="horizontal" className={`${container} ${className}`}>
      {options.map((option, index) => {
        const Icon = option.icon;
        const isActive = option.id === value;
        const active =
          variant === 'underline'
            ? 'border-primary text-text-primary'
            : 'bg-surface-1 text-text-primary shadow-[inset_0_0_0_1px_var(--border-light)]';
        const inactive =
          variant === 'underline'
            ? 'border-transparent text-text-muted hover:text-text-primary'
            : 'text-text-muted hover:text-text-primary active:bg-surface-1';
        return (
          <button
            key={option.id}
            ref={(el) => { refs.current[index] = el; }}
            role="tab"
            aria-selected={isActive}
            // Only the active segment is tabbable; arrows move within the group.
            tabIndex={isActive ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
            title={option.title ?? option.label}
            className={[
              'flex-1 flex items-center justify-center font-medium transition-colors whitespace-nowrap',
              'disabled:opacity-50 disabled:cursor-not-allowed',
              isStacked ? 'flex-col' : 'flex-row',
              variant === 'underline' ? 'border-b-2 -mb-px min-w-max' : 'rounded-sm',
              sizeClasses[size],
              isActive ? active : inactive,
            ].join(' ')}
          >
            {Icon && <Icon size={iconSize[size]} />}
            <span className="flex items-center gap-1">
              {option.label}
              {option.badge !== undefined && option.badge.count > 0 && (
                <span
                  title={option.badge.title}
                  className={[
                    'inline-flex items-center justify-center rounded-sm px-1 min-w-[18px] text-2xs font-medium tabular-nums border',
                    option.badge.emphasis
                      ? 'bg-warning-dim text-warning-text border-border-light'
                      : 'bg-surface-3 text-text-muted border-border',
                  ].join(' ')}
                >
                  {/* The glyph, not just the colour, marks the count that needs
                      attention — the distinction has to survive a greyscale
                      screenshot and a red-green colour deficiency alike. */}
                  {option.badge.emphasis ? '!' : ''}
                  {option.badge.count > 99 ? '99+' : option.badge.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
