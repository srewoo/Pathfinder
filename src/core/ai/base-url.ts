/**
 * Resolve a provider's API root, honouring an organisation gateway override.
 *
 * The override must be https — a gateway receives every prompt, and plain http
 * would put page content on the wire in clear. Loopback is the one exception,
 * so a developer can point at a local proxy. Anything else is rejected loudly
 * rather than silently falling back to the public endpoint, which would send
 * data somewhere the user configured it NOT to go.
 */
export function resolveBaseUrl(override: string | undefined, fallback: string): string {
  const trimmed = override?.trim();
  if (!trimmed) return fallback;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`Invalid custom API endpoint: ${trimmed}`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Custom API endpoint must use https (http is allowed only for localhost)');
  }
  return trimmed.replace(/\/+$/, '');
}
