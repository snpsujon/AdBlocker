import { validateCustomRules } from './rules';

export interface FeedFile {
  schema: 1;
  version: string;
  generatedAt: string;
  lists: Record<string, string[]>;
  hotfixes: string[];
  sha256: string;
}

export const FEED_MAX_BYTES = 2 * 1024 * 1024;

// Cosmetic separators: ##, #@#, #?#, #$#, #@$#, #%#, #@%#, #$?#, and HTML filtering $$.
const COSMETIC = /#@?[$%?]{0,2}#|\$@?\$/;
const SCRIPTLET = /#@?%#\/\/scriptlet\(|#@?#\+js\(/;
const RAW_JS = /#@?%#(?!\/\/scriptlet\()/;

export function isNetworkRule(rule: string): boolean {
  const r = rule.trim();
  if (r === '' || r.startsWith('!')) return false;
  return !COSMETIC.test(r);
}

export function isJsRule(rule: string): boolean {
  return RAW_JS.test(rule);
}

export function isScriptletRule(rule: string): boolean {
  return SCRIPTLET.test(rule);
}

export function sanitiseRules(lines: string[]): { rules: string[]; dropped: number } {
  const seen = new Set<string>();
  const rules: string[] = [];
  let dropped = 0;
  for (const line of lines) {
    const rule = line.trim();
    if (rule === '' || rule.startsWith('!')) continue;
    if (
      isJsRule(rule) ||
      isScriptletRule(rule) ||
      seen.has(rule) ||
      validateCustomRules(rule).length > 0
    ) {
      dropped++;
      continue;
    }
    seen.add(rule);
    rules.push(rule);
  }
  return { rules, dropped };
}

export function canonicalFeedBody(f: Omit<FeedFile, 'sha256'>): string {
  const lists: Record<string, string[]> = {};
  for (const key of Object.keys(f.lists).sort()) lists[key] = f.lists[key];
  return JSON.stringify({
    schema: f.schema,
    version: f.version,
    generatedAt: f.generatedAt,
    lists,
    hotfixes: f.hotfixes,
  });
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
