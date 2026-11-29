import { parse } from 'tldts';

/**
 * Registrable domain (eTLD+1) of an http(s) page URL, or the host for IPs / localhost.
 * Returns null for non-http(s) URLs, unparseable input, and the Chrome Web Store
 * (extensions cannot run there).
 */
export function getRegistrableDomain(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.hostname === 'chromewebstore.google.com') return null;
  if (u.hostname === 'chrome.google.com' && (u.pathname === '/webstore' || u.pathname.startsWith('/webstore/'))) {
    return null;
  }

  const p = parse(url);
  if (!p.hostname) return null;
  if (p.isIp || p.hostname === 'localhost') return p.hostname;
  return p.domain ?? p.hostname;
}
