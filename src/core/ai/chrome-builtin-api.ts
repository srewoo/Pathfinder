/**
 * Chrome's built-in model (Gemini Nano) through the Prompt API.
 *
 * Stable for extensions since Chrome 138 and exposed as the global
 * `LanguageModel` in every extension context, the service worker included. No
 * manifest permission is needed. `@types/chrome` does not describe it, so the
 * subset Pathfinder uses is typed here and read off `globalThis` — never
 * assumed to exist, because older Chrome, unsupported hardware and Android all
 * lack it.
 *
 * Two naming generations are handled: Chrome 138–147 reports the window as
 * `inputQuota`/`inputUsage` with `measureInputUsage()`; later releases use
 * `contextWindow`/`contextUsage` with `measureContextUsage()`.
 */

export type BuiltinAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export type BuiltinContentPart = { type: 'text'; value: string } | { type: 'image'; value: Blob };

export interface BuiltinPrompt {
  role: 'system' | 'user' | 'assistant';
  content: string | BuiltinContentPart[];
}

export interface BuiltinCreateOptions {
  initialPrompts?: BuiltinPrompt[];
  temperature?: number;
  topK?: number;
  signal?: AbortSignal;
  expectedInputs?: Array<{ type: 'text' | 'image'; languages?: string[] }>;
  expectedOutputs?: Array<{ type: 'text'; languages?: string[] }>;
  monitor?: (target: EventTarget) => void;
}

export interface BuiltinPromptOptions {
  signal?: AbortSignal;
  responseConstraint?: Record<string, unknown>;
}

export interface BuiltinSession {
  prompt(input: BuiltinPrompt[] | string, options?: BuiltinPromptOptions): Promise<string>;
  destroy(): void;
  contextWindow?: number;
  contextUsage?: number;
  inputQuota?: number;
  inputUsage?: number;
  measureContextUsage?(input: BuiltinPrompt[] | string): Promise<number>;
  measureInputUsage?(input: BuiltinPrompt[] | string): Promise<number>;
}

export interface BuiltinParams {
  defaultTopK: number;
  maxTopK: number;
  defaultTemperature: number;
  maxTemperature: number;
}

export interface LanguageModelStatic {
  availability(options?: Pick<BuiltinCreateOptions, 'expectedInputs' | 'expectedOutputs'>): Promise<BuiltinAvailability>;
  create(options?: BuiltinCreateOptions): Promise<BuiltinSession>;
  params?(): Promise<BuiltinParams>;
}

/** The model id Pathfinder records for usage and the model picker. */
export const BUILTIN_MODEL_ID = 'gemini-nano';

/** Languages the on-device model supports; Pathfinder's prompts are English. */
export const BUILTIN_LANGUAGES = ['en'] as const;

export function getLanguageModel(): LanguageModelStatic | undefined {
  const candidate = (globalThis as { LanguageModel?: LanguageModelStatic }).LanguageModel;
  return candidate && typeof candidate.create === 'function' ? candidate : undefined;
}

/** Tokens the session can hold in total, under either naming generation. */
export function contextWindowOf(session: BuiltinSession): number | undefined {
  return session.contextWindow ?? session.inputQuota;
}

/** Tokens `input` would use, or undefined when the browser cannot measure. */
export async function measureUsage(
  session: BuiltinSession,
  input: BuiltinPrompt[] | string
): Promise<number | undefined> {
  if (session.measureContextUsage) return session.measureContextUsage(input);
  if (session.measureInputUsage) return session.measureInputUsage(input);
  return undefined;
}

export interface BuiltinStatus {
  availability: BuiltinAvailability;
  /** Human-readable reason, written for the settings panel. */
  message: string;
}

const REQUIREMENTS =
  'Needs desktop Chrome 138+ (Windows 10/11, macOS 13+, Linux or ChromeOS on Chromebook Plus), ' +
  '22 GB free disk, and either a GPU with more than 4 GB VRAM or 16 GB RAM with 4+ CPU cores.';

/** Where the on-device model stands on this machine. Never throws. */
export async function checkBuiltinStatus(): Promise<BuiltinStatus> {
  const api = getLanguageModel();
  if (!api) {
    return { availability: 'unavailable', message: `Chrome built-in AI is not available in this browser. ${REQUIREMENTS}` };
  }
  try {
    const availability = await api.availability({
      expectedInputs: [{ type: 'text', languages: [...BUILTIN_LANGUAGES] }],
      expectedOutputs: [{ type: 'text', languages: [...BUILTIN_LANGUAGES] }],
    });
    const messages: Record<BuiltinAvailability, string> = {
      available: 'Gemini Nano is ready on this device.',
      downloadable: 'Gemini Nano is supported here but not downloaded yet — download it from Settings.',
      downloading: 'Gemini Nano is downloading. It will be ready when the download finishes.',
      unavailable: `This device cannot run Gemini Nano. ${REQUIREMENTS}`,
    };
    return { availability, message: messages[availability] };
  } catch (err) {
    return {
      availability: 'unavailable',
      message: `Could not check Chrome built-in AI: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Download Gemini Nano, reporting progress as a 0–1 fraction.
 *
 * Must be called from a user click in an extension page: Chrome only starts the
 * download with user activation, which the service worker never has. The model
 * is shared per extension origin, so once the side panel has fetched it the
 * worker can use it.
 */
export async function downloadBuiltinModel(onProgress: (fraction: number) => void): Promise<void> {
  const api = getLanguageModel();
  if (!api) throw new Error('Chrome built-in AI is not available in this browser.');
  const session = await api.create({
    expectedInputs: [{ type: 'text', languages: [...BUILTIN_LANGUAGES] }],
    expectedOutputs: [{ type: 'text', languages: [...BUILTIN_LANGUAGES] }],
    monitor(target) {
      target.addEventListener('downloadprogress', (event) => {
        const loaded = (event as Event & { loaded?: number }).loaded;
        if (typeof loaded === 'number') onProgress(Math.min(1, Math.max(0, loaded)));
      });
    },
  });
  session.destroy();
}
