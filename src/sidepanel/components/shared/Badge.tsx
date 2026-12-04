import React from 'react';

type BadgeVariant = 'primary' | 'success' | 'error' | 'warning' | 'info' | 'neutral' | 'positive' | 'negative' | 'edge';

interface BadgeProps {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
}

// Console chip: state only, the label face inside a 1px rule at 4px, tinted by
// meaning. No status dot: the word and the tint already say it.
const variantClasses: Record<BadgeVariant, string> = {
  primary: 'bg-primary-dim text-primary-text border-border-light',
  success: 'bg-success-dim text-success-text border-border-light',
  error: 'bg-error-dim text-error-text border-border-light',
  warning: 'bg-warning-dim text-warning-text border-border-light',
  info: 'bg-info-dim text-info-text border-border-light',
  neutral: 'bg-surface-3 text-text-secondary border-border',
  positive: 'bg-success-dim text-success-text border-border-light',
  negative: 'bg-error-dim text-error-text border-border-light',
  edge: 'bg-warning-dim text-warning-text border-border-light',
};

// `dot` is accepted for compatibility and deliberately renders nothing.
export function Badge({ variant = 'neutral', children, className = '' }: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1 px-1.5 py-px text-2xs font-medium border rounded-sm whitespace-nowrap',
        variantClasses[variant],
        className,
      ].join(' ')}
    >
      {children}
    </span>
  );
}
