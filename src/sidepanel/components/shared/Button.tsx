import React from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-quiet';
type Size = 'xs' | 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: React.ReactNode;
  fullWidth?: boolean;
}

/**
 * Weight follows consequence.
 *
 * `danger` used to be a 10%-opacity tint with a 30%-opacity border while
 * `secondary` was a solid fill — so "Delete" was visually LIGHTER than "Cancel",
 * which is exactly backwards for the pair that matters most. A confirmed
 * destructive action now carries the heaviest treatment in the set.
 *
 * `danger-quiet` exists for the other destructive case: an icon-only affordance in
 * a dense row, where a solid red fill per row would turn a list into an alarm.
 *
 * `success` was removed. A green button is not a hierarchy tier — if it means "the
 * confirming choice", that is `primary`.
 */
// Console's pair: the one primary control is an amber fill with dark ink; the
// rest are a 1px outline on the panel surface. Nothing glows or casts a shadow.
// A disabled control drops to the neutral surface with muted ink rather than a
// faded amber: "not yet available" must not read as "broken".
const DISABLED_NEUTRAL =
  'disabled:bg-surface-3 disabled:border-border-light disabled:text-text-muted disabled:hover:bg-surface-3';

const variantClasses: Record<Variant, string> = {
  primary: `bg-primary hover:bg-primary-hover active:bg-primary-hover text-primary-ink border-primary ${DISABLED_NEUTRAL}`,
  danger: `bg-error-dim hover:bg-error/20 active:bg-error/25 text-error-text border-error ${DISABLED_NEUTRAL}`,
  secondary: 'bg-surface-2 hover:bg-surface-3 active:bg-surface-3 text-text-primary border-border-light',
  'danger-quiet': 'bg-transparent hover:bg-error-dim active:bg-error-dim text-error-text border-transparent',
  ghost: 'bg-transparent hover:bg-surface-3 active:bg-surface-3 text-text-secondary hover:text-text-primary border-transparent',
};

// App density: 28 / 32 / 36px controls on the 6px control radius.
const sizeClasses: Record<Size, string> = {
  xs: 'h-8 min-w-8 px-2 text-2xs gap-1 rounded',
  sm: 'h-8 px-3 text-xs gap-1.5 rounded',
  md: 'h-9 px-4 text-xs gap-2 rounded',
};

/** The spinner was a fixed 12px, so on `md` it was visibly smaller than the icon. */
const spinnerSize: Record<Size, number> = { xs: 10, sm: 12, md: 14 };

export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  icon,
  fullWidth = false,
  children,
  className = '',
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={[
        'inline-flex items-center justify-center font-medium border transition-colors whitespace-nowrap',
        // Focus is base.css's instant 2px ring; nothing here suppresses it.
        variant === 'primary' || variant === 'danger' ? 'disabled:cursor-not-allowed' : 'disabled:opacity-50 disabled:cursor-not-allowed',
        variantClasses[variant],
        sizeClasses[size],
        fullWidth ? 'w-full' : '',
        className,
      ].join(' ')}
    >
      {loading ? (
        <Loader2 className="animate-spin" size={spinnerSize[size]} />
      ) : (
        icon && <span className="flex-shrink-0">{icon}</span>
      )}
      {children && <span>{children}</span>}
    </button>
  );
}
