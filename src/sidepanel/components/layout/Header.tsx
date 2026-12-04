import { Settings, Sun, Moon, HelpCircle } from 'lucide-react';
import { useSettingsStore } from '../../stores/settings-store';
import { useActiveOrigin, shortOrigin } from './AppContext';
import { hasAiAccess } from '../../../core/ai/client-from-settings';
import type { AIProvider } from '../../../storage/schemas';
import { BrandMark } from './BrandMark';

interface HeaderProps {
  onSettingsClick: () => void;
  /** Replay the first-run guided tour. */
  onHelpClick?: () => void;
  /**
   * What the panel is doing right now, if anything. Rendered in place of the
   * origin line while a run is in flight, because during a run that is the more
   * urgent of the two facts.
   */
  runState?: string;
}

const providerLabel: Record<AIProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'chrome-builtin': 'On-device',
};

/**
 * One row, and the second line spent on context rather than on a tagline.
 *
 * The subtitle used to read "AI QA Explorer" — a restatement of the product
 * name that cost a line of a 360px-wide panel on every screen. That line now
 * carries the thing every action here depends on and nothing else displayed:
 * which page the panel is pointed at, and whether a run is in progress.
 */
export function Header({ onSettingsClick, onHelpClick, runState }: HeaderProps) {
  const { provider, apiKey, apiBaseUrl, theme, setTheme } = useSettingsStore();
  const { origin, known } = useActiveOrigin();
  const hasKey = hasAiAccess({ provider, apiKey, apiBaseUrl });
  const isLight = theme === 'light';

  const toggleTheme = () => setTheme(isLight ? 'dark' : 'light');

  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border bg-surface flex-shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <BrandMark size={20} />
        <div className="min-w-0">
          {/* The wordmark beside the Route P mark, the same mark as the extension icon. */}
          <h1 className="text-sm font-medium text-text-primary leading-none tracking-[-0.02em]">
            Pathfinder
          </h1>
          <p className="flex items-center gap-1 text-2xs leading-tight mt-1 min-w-0">
            {runState ? (
              <span className="text-primary-text truncate">{runState}</span>
            ) : (
              <>
                {/* The page under test is a reading, so it is set in the measured face. */}
                <span
                  className={`truncate font-mono ${known ? 'text-text-muted' : 'text-warning-text'}`}
                  title={known ? origin : 'No page is open in this window'}
                >
                  {/* Explicitly unknown rather than a plausible-looking guess:
                      an invented origin is worse than a missing one, because a
                      run against the wrong page looks exactly like a run
                      against the right one until the results are wrong. */}
                  {known ? shortOrigin(origin) : 'no page detected'}
                </span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1 flex-shrink-0">
        <span
          className="mr-1"
          title={
            provider === 'chrome-builtin'
              ? 'Gemini Nano runs on this device; no key needed'
              : hasKey ? `${providerLabel[provider]} key configured` : 'No API key configured'
          }
        >
          <span className={`text-2xs hidden min-[340px]:inline ${hasKey ? 'text-text-muted' : 'text-warning-text'}`}>
            {hasKey ? providerLabel[provider] : 'No key'}
          </span>
        </span>

        <button
          onClick={toggleTheme}
          className="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors"
          title={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
          aria-label={isLight ? 'Switch to dark mode' : 'Switch to light mode'}
        >
          {isLight ? <Moon size={14} /> : <Sun size={14} />}
        </button>

        {onHelpClick && (
          <button
            onClick={onHelpClick}
            className="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors"
            title="Replay getting-started tour"
            aria-label="Replay getting-started tour"
          >
            <HelpCircle size={14} />
          </button>
        )}

        <button
          onClick={onSettingsClick}
          className="p-1.5 rounded text-text-muted hover:text-text-primary hover:bg-surface-3 active:bg-surface-3 transition-colors"
          title="Settings"
          aria-label="Settings"
        >
          <Settings size={14} />
        </button>
      </div>
    </div>
  );
}
