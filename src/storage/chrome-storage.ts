import type { Settings, AIProvider, ExecutionPreset } from './schemas';

const STORAGE_KEYS = {
  settings: 'pathfinder_settings',
  executionPresets: 'pathfinder_execution_presets',
  crawlUrl: 'pathfinder_crawl_url',
  lastExploreUrl: 'pathfinder_last_explore_url',
  analysisReports: 'pathfinder_analysis_reports',
} as const;

/** Session-storage key for the AI key when `apiKeyStorage` is 'session'. */
const SESSION_API_KEY = 'pathfinder_session_api_key';

const DEFAULT_SETTINGS: Settings = {
  provider: 'openai',
  apiKey: '',
  model: 'gpt-5',
  embeddingModel: 'text-embedding-3-small',
  maxExplorationDepth: 5,
  maxCrawlPages: 100,
  theme: 'light',
  useLocalEmbeddings: true,
  testConcurrency: 1,
  describeImages: false,
  agentMode: true,
  planningMode: 'auto',
  apiKeyStorage: 'persistent',
  redactPii: true,
  allowTestWrites: false,
  mediaRetentionMb: 200,
};

/**
 * `chrome.storage.session`: in memory only, cleared when the browser closes, and
 * by default readable only from extension pages and the worker — never from a
 * content script. Absent in some test environments, so callers must cope.
 */
function sessionArea(): chrome.storage.StorageArea | undefined {
  return chrome.storage?.session;
}

async function readSessionKey(): Promise<string> {
  const area = sessionArea();
  if (!area) return '';
  const result = await area.get(SESSION_API_KEY);
  const value = result[SESSION_API_KEY];
  return typeof value === 'string' ? value : '';
}

async function writeSessionKey(apiKey: string): Promise<void> {
  const area = sessionArea();
  if (!area) throw new Error('Session-only key storage is not available in this browser.');
  await area.set({ [SESSION_API_KEY]: apiKey });
}

async function clearSessionKey(): Promise<void> {
  await sessionArea()?.remove(SESSION_API_KEY);
}

/** Fields older versions persisted that must not linger (credentials included). */
const RETIRED_FIELDS = ['testrail'] as const;

function chromeGet<T>(key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(key, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(result[key] as T | undefined);
      }
    });
  });
}

function chromeSet(key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set({ [key]: value }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve();
      }
    });
  });
}

export const settingsStorage = {
  async get(): Promise<Settings> {
    let stored = (await chromeGet<Record<string, unknown>>(STORAGE_KEYS.settings)) ?? {};
    // TestRail sync was removed; its stored host/email/API key must not outlive it.
    if (RETIRED_FIELDS.some((field) => field in stored)) {
      const cleaned = { ...stored };
      for (const field of RETIRED_FIELDS) delete cleaned[field];
      await chromeSet(STORAGE_KEYS.settings, cleaned);
      stored = cleaned;
    }
    const settings: Settings = { ...DEFAULT_SETTINGS, ...(stored as Partial<Settings>) };
    if (settings.apiKeyStorage === 'session') settings.apiKey = await readSessionKey();
    return settings;
  },

  /**
   * Persist settings, keeping the key where the user chose.
   *
   * In session mode the key is written ONLY to session storage and blanked in
   * local storage, so switching modes also removes the copy left on disk.
   */
  async save(settings: Settings): Promise<void> {
    if (settings.apiKeyStorage === 'session') {
      await writeSessionKey(settings.apiKey);
      await chromeSet(STORAGE_KEYS.settings, { ...settings, apiKey: '' });
      return;
    }
    await clearSessionKey();
    await chromeSet(STORAGE_KEYS.settings, settings);
  },

  async patch(patch: Partial<Settings>): Promise<Settings> {
    const current = await settingsStorage.get();
    const updated = { ...current, ...patch };
    await settingsStorage.save(updated);
    return updated;
  },

  async getProvider(): Promise<AIProvider> {
    const settings = await settingsStorage.get();
    return settings.provider;
  },

  async getApiKey(): Promise<string> {
    const settings = await settingsStorage.get();
    return settings.apiKey;
  },

  async getModel(): Promise<string> {
    const settings = await settingsStorage.get();
    return settings.model;
  },

  async getEmbeddingModel(): Promise<string> {
    const settings = await settingsStorage.get();
    return settings.embeddingModel;
  },
};

export const executionPresetStorage = {
  async getAll(): Promise<ExecutionPreset[]> {
    const stored = await chromeGet<ExecutionPreset[]>(STORAGE_KEYS.executionPresets);
    return Array.isArray(stored) ? stored : [];
  },

  async saveAll(presets: ExecutionPreset[]): Promise<void> {
    await chromeSet(STORAGE_KEYS.executionPresets, presets);
  },

  async getById(id: string): Promise<ExecutionPreset | undefined> {
    const presets = await executionPresetStorage.getAll();
    return presets.find((preset) => preset.id === id);
  },

  async upsert(preset: ExecutionPreset): Promise<ExecutionPreset[]> {
    const presets = await executionPresetStorage.getAll();
    const next = presets.some((existing) => existing.id === preset.id)
      ? presets.map((existing) => (existing.id === preset.id ? preset : existing))
      : [...presets, preset];
    await executionPresetStorage.saveAll(next);
    return next;
  },

  async delete(id: string): Promise<ExecutionPreset[]> {
    const presets = await executionPresetStorage.getAll();
    const next = presets.filter((preset) => preset.id !== id);
    await executionPresetStorage.saveAll(next);
    return next;
  },
};

/**
 * Analysis reports, keyed by what they describe.
 *
 * Persisted so closing and reopening the side panel does not silently discard a
 * report the user has already paid for — an LLM-backed analysis is not cheap to
 * re-run, and losing it on a panel close reads as the feature being broken.
 */
export const analysisReportStorage = {
  async get<T = Record<string, unknown>>(): Promise<T> {
    return (await chromeGet<T>(STORAGE_KEYS.analysisReports)) ?? ({} as T);
  },

  async save(reports: Record<string, unknown>): Promise<void> {
    await chromeSet(STORAGE_KEYS.analysisReports, reports);
  },

  async clear(): Promise<void> {
    await chromeSet(STORAGE_KEYS.analysisReports, {});
  },
};
