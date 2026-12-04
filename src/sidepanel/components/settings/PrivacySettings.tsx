import { useState } from 'react';
import type { ReactNode } from 'react';
import { EyeOff, KeyRound, Network, HardDrive } from 'lucide-react';
import { useSettingsStore, MIN_MEDIA_MB, MAX_MEDIA_MB } from '../../stores/settings-store';
import { Button } from '../shared/Button';

interface ToggleRowProps {
  checked: boolean;
  onToggle: () => void;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}

/** Same checkbox-card pattern as the other settings toggles, with real checkbox semantics. */
function ToggleRow({ checked, onToggle, icon, title, children }: ToggleRowProps) {
  return (
    <div className="rounded-lg border border-border overflow-hidden">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={onToggle}
        className={[
          'w-full flex items-start gap-3 p-3 text-left transition-colors',
          checked ? 'bg-primary-dim' : 'bg-surface-2 hover:bg-surface-3',
        ].join(' ')}
      >
        <div className={`mt-0.5 flex-shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center ${checked ? 'border-primary bg-primary' : 'border-border'}`}>
          {checked && <div className="w-1.5 h-1.5 bg-white rounded-sm" />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            {icon}
            <span className="text-xs font-medium text-text-primary">{title}</span>
          </div>
          <p className="text-2xs text-text-muted mt-0.5">{children}</p>
        </div>
      </button>
    </div>
  );
}

/** Custom endpoint for an organisation LLM gateway that holds the key server-side. */
function GatewaySettings() {
  const store = useSettingsStore();
  const [url, setUrl] = useState(store.apiBaseUrl ?? '');
  const [error, setError] = useState<string | undefined>();
  const dirty = url.trim() !== (store.apiBaseUrl ?? '');

  // Called from the click: setApiBaseUrl requests host access to the gateway,
  // which Chrome only allows inside a user gesture.
  const apply = async () => setError(await store.setApiBaseUrl(url));

  return (
    <div className="space-y-1.5">
      <label htmlFor="api-base-url" className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
        <Network size={11} /> Custom API endpoint (optional)
      </label>
      <div className="flex items-center gap-1.5">
        <input
          id="api-base-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://llm-gateway.yourcompany.com/v1"
          className="flex-1 h-8 bg-surface-3 border border-border rounded-lg px-3 text-xs text-text-primary placeholder-text-muted outline-none focus:border-primary transition-colors font-mono"
        />
        <Button variant="secondary" size="xs" disabled={!dirty} onClick={() => void apply()}>
          {url.trim() ? 'Apply' : 'Clear'}
        </Button>
      </div>
      <p className="text-2xs text-text-muted">
        Route AI calls through your organisation&apos;s gateway or proxy. If it injects the key, leave the key field empty —
        nothing secret is then stored in the browser.
      </p>
      {error && <p role="alert" className="text-2xs text-error-text break-words">{error}</p>}
    </div>
  );
}

/** Storage cap for screenshots and screencast frames attached to results. */
function MediaRetention() {
  const store = useSettingsStore();
  const value = store.mediaRetentionMb ?? 200;
  return (
    <div className="space-y-1.5">
      <label htmlFor="media-retention" className="flex items-center gap-1.5 text-xs font-medium text-text-secondary">
        <HardDrive size={11} /> Screenshot &amp; recording storage cap (MB)
      </label>
      <input
        id="media-retention"
        type="number"
        min={MIN_MEDIA_MB}
        max={MAX_MEDIA_MB}
        step={10}
        value={value}
        onChange={(e) => void store.setMediaRetentionMb(Number(e.target.value))}
        className="w-full h-8 bg-surface-3 border border-border rounded-lg px-3 text-xs text-text-primary outline-none focus:border-primary transition-colors"
      />
      <p className="text-2xs text-text-muted">
        After each run, the oldest results lose their screenshots and recordings until media fits under this cap.
        Verdicts, steps and errors are always kept.
      </p>
    </div>
  );
}

export function PrivacySettings() {
  const store = useSettingsStore();
  const sessionOnly = store.apiKeyStorage === 'session';
  const redact = store.redactPii ?? true;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="text-xs font-semibold text-text-primary mb-1">Privacy &amp; Data</h2>
        <p className="text-2xs text-text-muted">What leaves the browser, and what stays on this device.</p>
      </div>

      <ToggleRow
        checked={redact}
        onToggle={() => void store.setRedactPii(!redact)}
        icon={<EyeOff size={11} className="text-primary flex-shrink-0" />}
        title="Redact personal data before AI calls"
      >
        Emails, card numbers, phone numbers, SSNs and API tokens are replaced with placeholders before text is sent
        to the AI provider, and restored in its reply. Names, addresses and screenshots are not redacted.
      </ToggleRow>

      <ToggleRow
        checked={sessionOnly}
        onToggle={() => void store.setApiKeyStorage(sessionOnly ? 'persistent' : 'session')}
        icon={<KeyRound size={11} className="text-primary flex-shrink-0" />}
        title="Forget the API key when the browser closes"
      >
        Keeps the key in memory only — never written to disk and not readable by page scripts. You re-enter it
        after a restart.
      </ToggleRow>

      <GatewaySettings />
      <MediaRetention />
    </div>
  );
}
