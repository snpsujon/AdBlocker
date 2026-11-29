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
