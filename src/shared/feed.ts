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
// Anchored to the domain prefix (no `$`, `#` or whitespace) so separators inside network options don't match.
const COSMETIC = /^[^#$\s]*(#@?[$%?]{0,2}#\^?|\$@?\$)/;
const REPLACE = /[$,]replace=/i;
const SCRIPTLET = /#@?%#\/\/scriptlet\(|#@?#\+js\(/;
const RAW_JS = /#@?%#(?!\/\/scriptlet\()/;

export function isNetworkRule(rule: string): boolean {
  const r = rule.trim();
  if (r === '' || r.startsWith('!')) return false;
  return !COSMETIC.test(r);
}

export type FeedRuleKind = 'hiding' | 'network' | 'rejected';

// The feed admits element-hiding and network rules only. Everything else
// (JS, scriptlets, HTML filtering, CSS injection, $replace) is rejected.
export function feedRuleKind(line: string): FeedRuleKind {
  if (/[\r\n]/.test(line)) return 'rejected';
  const r = line.trim();
  if (r === '' || r.startsWith('!')) return 'rejected';
  const m = COSMETIC.exec(r);
  if (m) {
    const sep = m[1];
    if (sep !== '##' && sep !== '#@#' && sep !== '#?#' && sep !== '#@?#') return 'rejected';
    if (/^(?:#@?[?]?#)\+js\(/.test(r.slice(m[0].length - sep.length))) return 'rejected';
    return 'hiding';
  }
  if (REPLACE.test(r)) return 'rejected';
  return 'network';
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
    if (/[\r\n]/.test(line)) {
      dropped++;
      continue;
    }
    const rule = line.trim();
    if (rule === '' || rule.startsWith('!')) continue;
    if (
      feedRuleKind(rule) === 'rejected' ||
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
  // Note: sort() is a no-op for integer-like keys (engines order them numerically per spec,
  // identical in Node/V8). `__proto__` keys are unsupported; the hash check then fails safe.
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
