/**
 * SPA route detection from the DOM, plus framework globals the worker read in
 * the page's MAIN world (see core/explorer/framework-globals.ts).
 *
 * Pure: it reads the document it is given and never injects anything into the
 * page. Injecting an inline <script> here is what a strict page CSP blocked.
 */

export interface FrameworkGlobals {
  nextPage?: string;
  nextRoutes?: string[];
  nuxtPath?: string;
}

export interface SpaRoutes {
  framework: string;
  routes: string[];
}

const MAX_ROUTES = 300;
const NEXT_INTERNAL = new Set(['/_buildManifest', '/_ssgManifest']);

/** A same-origin absolute path, without its query or hash. */
function pathOf(href: string | null): string | null {
  if (!href || !href.startsWith('/') || href.startsWith('//')) return null;
  return href.split('?')[0].split('#')[0];
}

function addGlobals(routes: Set<string>, globals: FrameworkGlobals | null): string {
  let framework = 'unknown';
  if (!globals) return framework;
  if (typeof globals.nextPage === 'string') {
    routes.add(globals.nextPage);
    framework = 'next.js';
  }
  if (Array.isArray(globals.nextRoutes)) {
    framework = 'next.js';
    for (const route of globals.nextRoutes) {
      if (typeof route === 'string' && route && !NEXT_INTERNAL.has(route)) routes.add(route);
    }
  }
  if (typeof globals.nuxtPath === 'string') {
    routes.add(globals.nuxtPath);
    if (framework === 'unknown') framework = 'nuxt';
  }
  return framework;
}

function addLinks(doc: Document, routes: Set<string>, selector: string): boolean {
  let found = false;
  doc.querySelectorAll(selector).forEach((el) => {
    const path = pathOf(el.getAttribute('href'));
    if (path) {
      routes.add(path);
      found = true;
    }
  });
  return found;
}

/** Routes from framework globals first, then navigation links, then every same-origin link. */
export function detectSPARoutes(doc: Document, globals: FrameworkGlobals | null): SpaRoutes {
  const routes = new Set<string>();
  let framework = addGlobals(routes, globals);
  if (addLinks(doc, routes, 'nav a[href], [role="navigation"] a[href], [role="menubar"] a[href]') && framework === 'unknown') {
    framework = 'dom-nav';
  }
  if (addLinks(doc, routes, 'a[href]') && framework === 'unknown') framework = 'href-links';
  return { framework, routes: [...routes].slice(0, MAX_ROUTES) };
}
