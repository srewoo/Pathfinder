import { CheckCircle2, X } from 'lucide-react';

interface NextStepBannerProps {
  /** Headline confirming what just finished, e.g. "App mapped — 24 pages". */
  title: string;
  /** Optional secondary line. */
  detail?: string;
  /** Label on the primary forward action, e.g. "Learn Flows". */
  ctaLabel: string;
  onContinue: () => void;
  /** When provided, shows a dismiss "X". */
  onDismiss?: () => void;
}

/**
 * Success → "Continue to next stage" hand-off. The single biggest UX fix for a
 * linear pipeline: when a stage finishes, tell the user it worked and give them
 * one obvious button to the next step instead of a dead-end. Mirrors the
 * auto-advance the execute→results stages already do.
 */
export function NextStepBanner({ title, detail, ctaLabel, onContinue, onDismiss }: NextStepBannerProps) {
  return (
    <div className="flex items-center gap-2.5 p-2.5 bg-success-dim border border-border-light rounded-lg">
      <CheckCircle2 size={16} className="text-success-text flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-text-primary truncate">{title}</p>
        {detail && <p className="text-2xs text-text-muted mt-0.5">{detail}</p>}
      </div>
      <button
        type="button"
        onClick={onContinue}
        className="h-8 px-3 text-xs font-medium rounded border border-primary bg-primary text-primary-ink hover:bg-primary-hover active:bg-primary-hover transition-colors flex-shrink-0 whitespace-nowrap"
      >
        {ctaLabel}
      </button>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors flex-shrink-0"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}
