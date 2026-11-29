import { validateCustomRules } from '../../src/shared/rules';

test('accepts common AdGuard / ABP / uBO rules', () => {
  expect(validateCustomRules([
    '||ads.example.com^', '@@||good.example.com^$document', 'example.com##.ad-banner',
    'example.com##+js(set-constant, foo, true)', "example.com#%#//scriptlet('abort-on-property-read', 'x')",
    '! comment', '',
  ].join('\n'))).toEqual([]);
});
test('rejects arbitrary JavaScript rules', () => {
  expect(validateCustomRules('example.com#%#alert(1)')).toEqual([{ line: 1, message: 'Custom JavaScript rules are not allowed' }]);
});
test('reports unparsable lines with their line number', () => {
  const errs = validateCustomRules('||ok.com^\n##\n||also-ok.com^');
  expect(errs).toHaveLength(1);
  expect(errs[0].line).toBe(2);
});

describe('engine line breaks and control characters', () => {
  const CTRL = 'Line contains an invalid control character';
  test('a form feed starts a new line, so a JS rule after it is reported on its own line', () => {
    expect(validateCustomRules('||ok.com^\na.com##.ad\fa.com#%#alert(1)')).toEqual([
      { line: 3, message: 'Custom JavaScript rules are not allowed' },
    ]);
  });
  test('rules joined by a form feed or a lone CR are separate valid lines', () => {
    expect(validateCustomRules('||a.com^\f||b.com^')).toEqual([]);
    expect(validateCustomRules('||a.com^\r||b.com^\r\n||c.com^\r#%#x()')).toEqual([
      { line: 4, message: 'Custom JavaScript rules are not allowed' },
    ]);
  });
  test('NUL and other control characters inside a rule are rejected', () => {
    expect(validateCustomRules('||a.com^\n||b\0.com^')).toEqual([{ line: 2, message: CTRL }]);
    for (const ch of ['\v', '\x1b', '\x7f', '\u0085', '\u2028', '\u2029']) {
      expect(validateCustomRules(`a.com##.x${ch}y`), JSON.stringify(ch)).toEqual([{ line: 1, message: CTRL }]);
    }
  });
  test('a tab inside a rule is allowed (agtree parses it; bundled lists use it in attribute values)', () => {
    expect(validateCustomRules('a.com##[style="a:\tb"]')).toEqual([]);
  });
});
