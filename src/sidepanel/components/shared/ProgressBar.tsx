
interface ProgressBarProps {
  value: number;
  max?: number;
  label?: string;
  sublabel?: string;
  variant?: 'primary' | 'success' | 'warning' | 'error';
  /** Accepted for callers; the bar no longer pulses (motion is state, not decoration). */
  animated?: boolean;
}

const barColors = {
  primary: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
};

export function ProgressBar({
  value,
  max = 100,
  label,
  sublabel,
  variant = 'primary',
}: ProgressBarProps) {
  const percentage = Math.min(100, Math.max(0, Math.round((value / max) * 100)));

  return (
    <div className="space-y-1.5">
      {(label || sublabel) && (
        <div className="flex items-center justify-between">
          {label && <span className="text-xs text-text-secondary truncate">{label}</span>}
          {sublabel && <span className="text-xs text-text-muted ml-2 flex-shrink-0">{sublabel}</span>}
        </div>
      )}
      <div
        className="h-1.5 bg-surface-3 rounded-sm overflow-hidden"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percentage}
      >
        {/* Grows by transform, never by width: the bar moves without re-laying
            out the panel on every update. Motion is the value changing, nothing more. */}
        <div
          className={['h-full w-full origin-left transition-transform duration-200', barColors[variant]].join(' ')}
          style={{ transform: `scaleX(${percentage / 100})` }}
        />
      </div>
      <div className="text-right">
        <span className="text-2xs text-text-muted font-mono">{percentage}%</span>
      </div>
    </div>
  );
}
