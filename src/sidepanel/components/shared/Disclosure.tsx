import React, { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';

interface DisclosureProps {
  /** What is hidden, in words: "Advanced settings", "How snapshots work". */
  summary: string;
  /** One line shown beside the summary while closed, e.g. a count or the current value. */
  hint?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Progressive disclosure: the secondary thing stays one click away instead of
 * on screen. A real button with `aria-expanded` and `aria-controls`, so the
 * state is announced and the region is reachable by keyboard.
 */
export function Disclosure({ summary, hint, defaultOpen = false, children, className = '' }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const regionId = useId();
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-1.5 h-8 text-left text-xs font-medium text-text-secondary hover:text-text-primary active:text-text-primary transition-colors"
      >
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`flex-shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
        />
        <span>{summary}</span>
        {hint && !open && <span className="ml-auto text-2xs font-normal text-text-muted truncate">{hint}</span>}
      </button>
      {open && (
        <div id={regionId} className="pt-2">
          {children}
        </div>
      )}
    </div>
  );
}
