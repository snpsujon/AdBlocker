import { RuleParser } from '@adguard/agtree';
import type { RuleError } from './types';

const JS_MESSAGE = 'Custom JavaScript rules are not allowed';

// JS injection rules: `#%#` / `#@%#`. Only the //scriptlet(...) form is allowed.
const JS_RULE = /#@?%#(?!\/\/scriptlet\()/;
// Cosmetic rule separators with nothing after them (e.g. a bare `##`).
const EMPTY_COSMETIC = /^(?:[^#]*)#[@?$%]*#\s*$/;

export function validateCustomRules(raw: string): RuleError[] {
  const errors: RuleError[] = [];
  raw.split(/\r?\n/).forEach((text, i) => {
    const line = i + 1;
    const rule = text.trim();
    if (rule === '' || rule.startsWith('!')) return;
    if (JS_RULE.test(rule)) {
      errors.push({ line, message: JS_MESSAGE });
      return;
    }
    if (EMPTY_COSMETIC.test(rule)) {
      errors.push({ line, message: 'Cosmetic rule has an empty body' });
      return;
    }
    try {
      const node = RuleParser.parse(rule);
      if (node.type === 'InvalidRule') {
        errors.push({ line, message: node.error?.message ?? 'Invalid rule' });
      }
    } catch (e) {
      errors.push({ line, message: e instanceof Error ? e.message : 'Invalid rule' });
    }
  });
  return errors;
}
