import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/storage/chrome-storage', () => ({
  settingsStorage: { get: vi.fn(), save: vi.fn().mockResolvedValue(undefined) },
  executionPresetStorage: { getAll: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../../src/storage/response-body-store', () => ({
  clearRetainedBodies: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../src/messaging/messenger', () => ({ sendToBackground: vi.fn() }));
vi.mock('../../../src/drivers/host-permissions', () => ({
  hasPermissionFor: vi.fn().mockResolvedValue(false),
  requestPermissionFor: vi.fn().mockResolvedValue(true),
}));

const { useSettingsStore, MAX_MEDIA_MB, MIN_MEDIA_MB } = await import('../../../src/sidepanel/stores/settings-store');
const { requestPermissionFor } = await import('../../../src/drivers/host-permissions');
const { sendToBackground } = await import('../../../src/messaging/messenger');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requestPermissionFor).mockResolvedValue(true);
  useSettingsStore.setState({ apiKey: '', apiBaseUrl: undefined, provider: 'openai' });
});

describe('settings store — privacy controls', () => {
  it('given_an_https_gateway_then_access_is_requested_and_it_is_saved', async () => {
    const error = await useSettingsStore.getState().setApiBaseUrl('https://gw.corp.example/v1');
    expect(error).toBeUndefined();
    expect(requestPermissionFor).toHaveBeenCalledWith(['https://gw.corp.example/v1']);
    expect(useSettingsStore.getState().apiBaseUrl).toBe('https://gw.corp.example/v1');
  });

  it('given_a_plain_http_gateway_then_it_is_refused_without_a_permission_prompt', async () => {
    const error = await useSettingsStore.getState().setApiBaseUrl('http://gw.corp.example/v1');
    expect(error).toMatch(/https/);
    expect(requestPermissionFor).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().apiBaseUrl).toBeUndefined();
  });

  it('given_access_is_declined_then_the_gateway_is_not_saved', async () => {
    vi.mocked(requestPermissionFor).mockResolvedValue(false);
    const error = await useSettingsStore.getState().setApiBaseUrl('https://gw.corp.example/v1');
    expect(error).toMatch(/declined/);
    expect(useSettingsStore.getState().apiBaseUrl).toBeUndefined();
  });

  it('given_a_gateway_and_no_key_then_testing_lists_models_through_the_gateway', async () => {
    useSettingsStore.setState({ apiBaseUrl: 'https://gw.corp.example/v1' });
    vi.mocked(sendToBackground).mockResolvedValue({ success: true, models: [] } as never);
    await useSettingsStore.getState().testApiKey();
    expect(sendToBackground).toHaveBeenCalledWith({
      type: 'LIST_MODELS',
      payload: { provider: 'openai', apiKey: '', baseUrl: 'https://gw.corp.example/v1' },
    });
  });

  it.each([[0, MIN_MEDIA_MB], [999_999, MAX_MEDIA_MB], [123.6, 124]])(
    'given_a_retention_of_%s_MB_then_it_is_clamped_to_%s',
    async (input, expected) => {
      await useSettingsStore.getState().setMediaRetentionMb(input);
      expect(useSettingsStore.getState().mediaRetentionMb).toBe(expected);
    }
  );

  it('given_the_on_device_provider_is_chosen_then_local_embeddings_are_switched_on', async () => {
    useSettingsStore.setState({ useLocalEmbeddings: false });
    await useSettingsStore.getState().setProvider('chrome-builtin');
    const state = useSettingsStore.getState();
    expect(state.useLocalEmbeddings).toBe(true);
    expect(state.model).toBe('gemini-nano');
  });

  it('given_the_on_device_provider_then_testing_checks_the_device_without_a_key_or_permission', async () => {
    useSettingsStore.setState({ provider: 'chrome-builtin', apiKey: '' });
    vi.mocked(sendToBackground).mockResolvedValue({
      success: true,
      models: [{ id: 'gemini-nano', label: 'Gemini Nano (on-device)', kind: 'chat' }],
    } as never);
    await useSettingsStore.getState().testApiKey();
    expect(requestPermissionFor).not.toHaveBeenCalled();
    expect(sendToBackground).toHaveBeenCalledWith({
      type: 'LIST_MODELS',
      payload: { provider: 'chrome-builtin', apiKey: '' },
    });
    expect(useSettingsStore.getState().keyTest.state).toBe('ok');
  });
});
