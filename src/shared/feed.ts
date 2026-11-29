import { RuleParser } from '@adguard/agtree';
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

const SCRIPTLET = /#@?%#\/\/scriptlet\(|#@?#\+js\(/;
const RAW_JS = /#@?%#(?!\/\/scriptlet\()/;

// Content-modifying network options are never admitted.
const BODY_MODIFIERS = new Set(['replace', 'jsonprune', 'hls']);

export type FeedRuleKind = 'hiding' | 'network' | 'rejected';

/**
 * C0 controls (tab included), DEL, C1 controls (NEL included) and the Unicode line/paragraph separators.
 * tsurlfilter splits rule text on LF, CR and FF (findNextLineBreakIndex), so a feed line carrying one of
 * them would reach the engine as several rules. Feed rules have no legitimate use for any of these.
 */
export const FEED_FORBIDDEN_CHARS = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/;

/** The line breaks tsurlfilter recognises when it splits rule text: CRLF, LF, CR and FF. */
export const ENGINE_LINE_BREAK = /\r\n|[\r\n\f]/;

// Classification comes from the agtree parse so counting and admission cannot disagree.
// Admitted: network rules without $replace, and element-hiding rules (##, #@#, #?#, #@?#).
// Everything else (JS, scriptlets, HTML filtering, CSS injection incl. :style()/:remove(),
// comments, unparsable) is rejected. Fails closed: agtree reads a regex option such as
// `$removeparam=/#%#/` as a JS rule, so that rule is rejected.
// A network "pattern" containing whitespace (e.g. `a.com ##^x`) is really a malformed
// cosmetic rule the engine might still interpret, so it is rejected.
export function feedRuleKind(line: string): FeedRuleKind {
  if (FEED_FORBIDDEN_CHARS.test(line)) return 'rejected';
  const r = line.trim();
  if (r === '' || r.startsWith('!')) return 'rejected';
  let node: ReturnType<typeof RuleParser.parse>;
  try {
    node = RuleParser.parse(r);
  } catch {
    return 'rejected';
  }
  if (node.type === 'NetworkRule') {
    if (/\s/.test(node.pattern.value)) return 'rejected';
    const hasBodyModifier = node.modifiers?.children.some((m) =>
      BODY_MODIFIERS.has(m.name.value.toLowerCase()),
    );
    return hasBodyModifier ? 'rejected' : 'network';
  }
  if (node.type === 'ElementHidingRule') {
    return /:(?:style|remove(?:-attr|-class)?)\s*\(/i.test(r) ? 'rejected' : 'hiding';
  }
  return 'rejected';
}

export function isNetworkRule(rule: string): boolean {
  return feedRuleKind(rule) === 'network';
}

export function isJsRule(rule: string): boolean {
  return RAW_JS.test(rule);
}

export function isScriptletRule(rule: string): boolean {
  return SCRIPTLET.test(rule);
}

/** Why sanitising dropped a line: a disallowed kind (or a control character), a repeat, or unparsable. */
export type FeedRuleDrop = { index: number; rule: string; reason: 'kind' | 'control' | 'duplicate' | 'invalid'; firstIndex?: number };

/** Per-line verdicts behind sanitiseRules: kept rules plus every non-blank, non-comment line it drops. */
export function auditRules(lines: string[]): { rules: string[]; drops: FeedRuleDrop[] } {
  const seen = new Map<string, number>();
  const rules: string[] = [];
  const drops: FeedRuleDrop[] = [];
  lines.forEach((line, index) => {
    const rule = line.trim();
    if (FEED_FORBIDDEN_CHARS.test(line)) {
      drops.push({ index, rule, reason: 'control' });
      return;
    }
    if (rule === '' || rule.startsWith('!')) return;
    if (feedRuleKind(rule) === 'rejected' || isJsRule(rule) || isScriptletRule(rule)) {
      drops.push({ index, rule, reason: 'kind' });
      return;
    }
    const first = seen.get(rule);
    if (first !== undefined) {
      drops.push({ index, rule, reason: 'duplicate', firstIndex: first });
      return;
    }
    if (validateCustomRules(rule).length > 0) {
      drops.push({ index, rule, reason: 'invalid' });
      return;
    }
    seen.set(rule, index);
    rules.push(rule);
  });
  return { rules, drops };
}

export function sanitiseRules(lines: string[]): { rules: string[]; dropped: number } {
  const { rules, drops } = auditRules(lines);
  return { rules, dropped: drops.length };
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
