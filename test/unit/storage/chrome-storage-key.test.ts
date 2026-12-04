/**
 * Where the AI key lives. Uses a tiny in-memory stand-in for each storage area
 * so the assertions are about what would be on disk versus in session memory.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { settingsStorage } from '../../../src/storage/chrome-storage';

type Area = Record<string, unknown>;

function callbackArea(store: Area) {
  return {
    get: (key: string, cb: (r: Area) => void) => cb({ [key]: store[key] }),
    set: (items: Area, cb?: () => void) => {
      Object.assign(store, structuredClone(items));
      cb?.();
    },
  };
}

function promiseArea(store: Area) {
  return {
    get: async (key: string) => ({ [key]: store[key] }),
    set: async (items: Area) => void Object.assign(store, items),
    remove: async (key: string) => void delete store[key],
  };
}

let local: Area;
let session: Area;
let original: typeof chrome.storage;

beforeEach(() => {
  local = {};
  session = {};
  original = chrome.storage;
  (chrome as unknown as { storage: unknown }).storage = {
    local: callbackArea(local),
    session: promiseArea(session),
  };
});

afterEach(() => {
  (chrome as unknown as { storage: unknown }).storage = original;
});

const SETTINGS_KEY = 'pathfinder_settings';
const SESSION_KEY = 'pathfinder_session_api_key';

describe('settingsStorage key placement', () => {
  it('given_persistent_mode_then_the_key_is_stored_locally_and_session_is_cleared', async () => {
    session[SESSION_KEY] = 'stale';
    const settings = await settingsStorage.get();
    await settingsStorage.save({ ...settings, apiKey: 'sk-disk', apiKeyStorage: 'persistent' });

    expect((local[SETTINGS_KEY] as { apiKey: string }).apiKey).toBe('sk-disk');
    expect(session[SESSION_KEY]).toBeUndefined();
  });

  it('given_session_mode_then_the_key_never_touches_local_storage', async () => {
    const settings = await settingsStorage.get();
    await settingsStorage.save({ ...settings, apiKey: 'sk-memory', apiKeyStorage: 'session' });

    expect((local[SETTINGS_KEY] as { apiKey: string }).apiKey).toBe('');
    expect(session[SESSION_KEY]).toBe('sk-memory');
    expect((await settingsStorage.get()).apiKey).toBe('sk-memory');
  });

  it('given_switching_from_persistent_to_session_then_the_disk_copy_is_blanked', async () => {
    const settings = await settingsStorage.get();
    await settingsStorage.save({ ...settings, apiKey: 'sk-1', apiKeyStorage: 'persistent' });
    await settingsStorage.save({ ...settings, apiKey: 'sk-1', apiKeyStorage: 'session' });

    expect(JSON.stringify(local)).not.toContain('sk-1');
  });

  it('given_session_mode_after_a_browser_restart_then_the_key_is_empty', async () => {
    const settings = await settingsStorage.get();
    await settingsStorage.save({ ...settings, apiKey: 'sk-memory', apiKeyStorage: 'session' });
    for (const key of Object.keys(session)) delete session[key];

    expect((await settingsStorage.get()).apiKey).toBe('');
  });

  it('given_legacy_testrail_credentials_then_reading_settings_purges_them', async () => {
    local[SETTINGS_KEY] = { provider: 'openai', testrail: { host: 'h', email: 'e', apiKey: 'tr-secret' } };
    const settings = await settingsStorage.get();

    expect(settings).not.toHaveProperty('testrail');
    expect(JSON.stringify(local)).not.toContain('tr-secret');
  });

  it('given_no_stored_settings_then_privacy_defaults_apply', async () => {
    const settings = await settingsStorage.get();
    expect(settings.redactPii).toBe(true);
    expect(settings.apiKeyStorage).toBe('persistent');
    expect(settings.mediaRetentionMb).toBe(200);
  });
});
