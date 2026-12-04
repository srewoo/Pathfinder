import { useEffect, useState } from 'react';
import { Cpu, Download, ShieldCheck, AlertTriangle } from 'lucide-react';
import {
  checkBuiltinStatus,
  downloadBuiltinModel,
  type BuiltinStatus,
} from '../../../core/ai/chrome-builtin-api';
import { useSettingsStore } from '../../stores/settings-store';
import { Button } from '../shared/Button';
import { TestKeyButton } from './ModelSelect';

/**
 * Setup for the on-device provider, shown in place of the API-key field.
 *
 * Shows where the model stands on this machine and offers the download, which
 * has to start here: Chrome only begins it from a user click. The trade-off is
 * stated up front rather than discovered through worse tests.
 */
export function ChromeBuiltinSetup() {
  const store = useSettingsStore();
  const [status, setStatus] = useState<BuiltinStatus | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    void checkBuiltinStatus().then((s) => {
      if (!cancelled) setStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const download = async () => {
    setError(undefined);
    setProgress(0);
    try {
      await downloadBuiltinModel(setProgress);
      setStatus(await checkBuiltinStatus());
      await store.checkBuiltinModel();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
    }
  };

  const canDownload = status?.availability === 'downloadable' || status?.availability === 'downloading';

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-surface-2 p-3">
      <div className="flex items-center gap-1.5">
        <Cpu size={14} className="text-text-muted flex-shrink-0" />
        <span className="text-xs font-medium text-text-primary">Gemini Nano, on this device</span>
      </div>

      <p className="flex items-start gap-1.5 text-2xs text-text-muted">
        <ShieldCheck size={14} className="text-success-text flex-shrink-0 mt-0.5" />
        No API key and no cost. Page content never leaves this machine, and embeddings run locally too.
      </p>
      <p className="flex items-start gap-1.5 text-2xs text-warning-text">
        <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
        A much smaller model than the cloud options: large pages are trimmed to fit, and generated tests need
        more review. Switch to a cloud provider for complex apps.
      </p>

      <p role="status" className="text-2xs text-text-secondary">
        {status ? status.message : 'Checking this device…'}
      </p>

      {progress !== null && (
        <div
          className="h-1.5 rounded-full bg-surface-3 overflow-hidden"
          role="progressbar"
          aria-label="Gemini Nano download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <div className="h-full w-full origin-left bg-primary transition-transform" style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}

      {canDownload && progress === null && (
        <Button variant="secondary" size="xs" icon={<Download size={14} />} onClick={() => void download()}>
          Download model (needs 22 GB free disk)
        </Button>
      )}

      {status?.availability === 'available' && (
        <TestKeyButton
          status={store.keyTest}
          onTest={() => void store.checkBuiltinModel()}
          disabled={false}
          label="Check model"
          busyLabel="Checking…"
        />
      )}

      {error && <p role="alert" className="text-2xs text-error-text break-words">{error}</p>}
    </div>
  );
}
