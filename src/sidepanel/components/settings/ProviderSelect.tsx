import type { AIProvider } from '../../../storage/schemas';

interface ProviderSelectProps {
  value: AIProvider;
  onChange: (provider: AIProvider) => void;
}

const providers: { id: AIProvider; name: string; description: string }[] = [
  { id: 'openai', name: 'OpenAI', description: 'GPT-5 series, text-embedding-3-small' },
  { id: 'anthropic', name: 'Anthropic', description: 'Claude Sonnet 4.6 / Opus 4.7' },
  { id: 'google', name: 'Google AI', description: 'Gemini 3 Pro, text-embedding-004' },
  {
    id: 'chrome-builtin',
    name: 'Chrome built-in (on-device)',
    description: 'Gemini Nano: free, offline, private; a smaller model',
  },
];

export function ProviderSelect({ value, onChange }: ProviderSelectProps) {
  return (
    <div className="space-y-2">
      <label className="block text-xs font-medium text-text-secondary">AI provider</label>
      {/* One surface divided by hairlines, not four floating cards. */}
      <div role="radiogroup" aria-label="AI provider" className="rounded-lg border border-border divide-y divide-border overflow-hidden">
        {providers.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={value === p.id}
            onClick={() => onChange(p.id)}
            className={[
              'w-full flex items-start gap-3 px-3 py-2.5 text-left transition-colors',
              value === p.id ? 'bg-surface-3' : 'bg-surface-2 hover:bg-surface-3 active:bg-surface-3',
            ].join(' ')}
          >
            <div
              className={`w-3 h-3 rounded-full border-2 mt-0.5 flex-shrink-0 transition-colors ${
                value === p.id ? 'border-primary bg-primary' : 'border-text-muted'
              }`}
            />
            <div>
              <div className="text-xs font-medium text-text-primary">{p.name}</div>
              <div className="text-2xs text-text-muted mt-0.5">{p.description}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
