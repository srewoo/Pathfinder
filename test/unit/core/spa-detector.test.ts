/**
 * The worker side of SPA route detection: framework globals are read in the
 * page's MAIN world through chrome.scripting (exempt from the page's CSP) and
 * passed to the content script, which no longer injects anything.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/messaging/messenger', () => ({ sendToContentScript: vi.fn() }));

const { detectSPARoutes } = await import('../../../src/core/explorer/spa-detector');
const { readFrameworkGlobalsInPage } = await import('../../../src/core/explorer/framework-globals');
const { sendToContentScript } = await import('../../../src/messaging/messenger');
// The worker registers the Chrome reader at start-up; the test does the same.
await import('../../../src/drivers/framework-globals-reader');

const executeScript = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  (chrome as unknown as { scripting: unknown }).scripting = { executeScript };
  vi.mocked(sendToContentScript).mockResolvedValue({ payload: { framework: 'next.js', routes: ['/rooms'] } } as never);
});

describe('detectSPARoutes (worker)', () => {
  it('given_a_tab_then_globals_are_read_in_the_main_world_and_passed_to_the_content_script', async () => {
    executeScript.mockResolvedValue([{ result: { nextPage: '/rooms' } }]);
    const urls = await detectSPARoutes(7, 'https://app.example.com');

    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7 }, world: 'MAIN', func: readFrameworkGlobalsInPage })
    );
    expect(sendToContentScript).toHaveBeenCalledWith(7, {
      type: 'DETECT_SPA_ROUTES',
      payload: { pageGlobals: { nextPage: '/rooms' } },
    });
    expect(urls).toEqual(['https://app.example.com/rooms']);
  });

  it('given_the_main_world_read_is_refused_then_detection_still_runs_on_the_dom', async () => {
    executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
    await detectSPARoutes(7, 'https://app.example.com');
    expect(sendToContentScript).toHaveBeenCalledWith(7, {
      type: 'DETECT_SPA_ROUTES',
      payload: { pageGlobals: null },
    });
  });
});

describe('the framework-globals port', () => {
  it('given_no_reader_registered_then_it_returns_null_instead_of_throwing', async () => {
    const port = await import('../../../src/core/explorer/framework-globals');
    const { readFrameworkGlobalsViaScripting } = await import('../../../src/drivers/framework-globals-reader');
    port.registerFrameworkGlobalsReader(null);
    await expect(port.readFrameworkGlobals(1)).resolves.toBeNull();
    port.registerFrameworkGlobalsReader(readFrameworkGlobalsViaScripting);
  });
});

describe('readFrameworkGlobalsInPage', () => {
  it('given_next_and_nuxt_globals_on_window_then_it_returns_plain_json', () => {
    const w = window as unknown as Record<string, unknown>;
    w.__NEXT_DATA__ = { page: '/rooms/[id]' };
    w.__BUILD_MANIFEST = { '/': [], '/rooms': [] };
    w.__NUXT__ = { state: { route: { path: '/catalog' } } };
    expect(readFrameworkGlobalsInPage()).toEqual({
      nextPage: '/rooms/[id]',
      nextRoutes: ['/', '/rooms'],
      nuxtPath: '/catalog',
    });
    delete w.__NEXT_DATA__; delete w.__BUILD_MANIFEST; delete w.__NUXT__;
  });

  it('given_no_framework_then_it_returns_an_empty_object', () => {
    expect(readFrameworkGlobalsInPage()).toEqual({});
  });
});
