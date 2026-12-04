/**
 * SPA route detection in the content script.
 *
 * Regression: it used to append an inline <script> to the page to read
 * framework globals, which a strict page CSP blocks and Chrome reports as an
 * extension error. The globals are now read by the worker in the MAIN world
 * and handed in, so detection itself must never touch a script element.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { detectSPARoutes } from '../../../src/content/spa-routes';

beforeEach(() => {
  document.body.innerHTML = `
    <nav><a href="/dashboard">Dashboard</a><a href="/settings?tab=1">Settings</a></nav>
    <a href="/help#top">Help</a>
    <a href="//cdn.example.com/x">CDN</a>
    <a href="https://elsewhere.example/">Off-site</a>`;
});

describe('detectSPARoutes', () => {
  it('given_any_page_then_it_never_injects_a_script_element', () => {
    const create = vi.spyOn(document, 'createElement');
    detectSPARoutes(document, null);
    expect(create.mock.calls.some(([tag]) => String(tag).toLowerCase() === 'script')).toBe(false);
    expect(document.querySelectorAll('script').length).toBe(0);
    create.mockRestore();
  });

  it('given_next_globals_then_their_routes_are_used_and_framework_is_next', () => {
    const result = detectSPARoutes(document, {
      nextPage: '/rooms/[id]',
      nextRoutes: ['/', '/rooms', '/_buildManifest', '/_ssgManifest'],
    });
    expect(result.framework).toBe('next.js');
    expect(result.routes).toEqual(expect.arrayContaining(['/rooms/[id]', '/', '/rooms']));
    expect(result.routes).not.toContain('/_buildManifest');
    expect(result.routes).not.toContain('/_ssgManifest');
  });

  it('given_nuxt_globals_then_framework_is_nuxt', () => {
    expect(detectSPARoutes(document, { nuxtPath: '/catalog' }).framework).toBe('nuxt');
  });

  it('given_no_globals_then_it_falls_back_to_navigation_links_without_query_or_hash', () => {
    const result = detectSPARoutes(document, null);
    expect(result.framework).toBe('dom-nav');
    expect(result.routes).toEqual(expect.arrayContaining(['/dashboard', '/settings', '/help']));
    expect(result.routes.some((r) => r.startsWith('//') || r.startsWith('http'))).toBe(false);
  });

  it('given_malformed_globals_then_bad_entries_are_ignored_rather_than_throwing', () => {
    const result = detectSPARoutes(document, { nextRoutes: [42 as unknown as string, '/ok'] });
    expect(result.routes).toContain('/ok');
  });
});
