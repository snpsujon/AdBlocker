import { RuleParser } from '@adguard/agtree';
import type { RuleError } from './types';

const JS_MESSAGE = 'Custom JavaScript rules are not allowed';

// JS injection rules: `#%#` / `#@%#`. Only the //scriptlet(...) form is allowed.
const JS_RULE = /#@?%#(?!\/\/scriptlet\()/;
// The line breaks tsurlfilter splits rule text on (CRLF, LF, CR, FF): line numbers match what the engine sees.
const ENGINE_LINE_BREAK = /\r\n|[\r\n\f]/;
// Other C0/C1 controls, DEL and U+2028/U+2029. Tab is allowed: agtree parses it and bundled lists use it.
const CONTROL_CHAR = /[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f\u2028\u2029]/;

// Cosmetic rule separators with nothing after them (e.g. a bare `##`).
const EMPTY_COSMETIC = /^(?:[^#]*)#[@?$%]*#\s*$/;

export function validateCustomRules(raw: string): RuleError[] {
  const errors: RuleError[] = [];
  raw.split(ENGINE_LINE_BREAK).forEach((text, i) => {
    const line = i + 1;
    if (CONTROL_CHAR.test(text)) {
      errors.push({ line, message: 'Line contains an invalid control character' });
      return;
    }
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
