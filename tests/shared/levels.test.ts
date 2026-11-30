import { effectiveUserRules, setSiteLevel, siteLevelOf, siteLevelRules } from '../../src/shared/levels';
import { validateCustomRules } from '../../src/shared/rules';
import { DEFAULT_SETTINGS, mergeSettings } from '../../src/shared/settings';

test('relaxed turns off hiding and page scripts; strict blocks third-party scripts and frames', () => {
  expect(siteLevelRules(mergeSettings({ siteLevels: { 'b.com': 'strict', 'a.com': 'relaxed' } }).siteLevels)).toEqual([
    '@@||a.com^$elemhide',
    '*$third-party,script,subdocument,domain=b.com',
  ]);
});

test('generated rules pass the same rule check as custom rules', () => {
  const rules = siteLevelRules(mergeSettings({ siteLevels: { 'a.com': 'relaxed', 'b.co.uk': 'strict' } }).siteLevels);
  expect(validateCustomRules(rules.join('\n'))).toEqual([]);
});

test('a domain that would inject rule syntax is never written into a rule', () => {
  expect(siteLevelRules({ 'a.com^$all,badfilter': 'relaxed', 'x.com\nexample.com#%#alert(1)': 'strict' } as any)).toEqual([]);
});

test('effectiveUserRules appends level rules after the user\'s rules', () => {
  expect(effectiveUserRules({ customRules: 'x.com##.ad\n\n', siteLevels: { 'a.com': 'relaxed' } })).toBe('x.com##.ad\n@@||a.com^$elemhide');
  expect(effectiveUserRules({ customRules: '', siteLevels: { 'a.com': 'relaxed' } })).toBe('@@||a.com^$elemhide');
  expect(effectiveUserRules({ customRules: 'keep  ', siteLevels: {} })).toBe('keep  ');
});

test('setSiteLevel / siteLevelOf', () => {
  let s = setSiteLevel(DEFAULT_SETTINGS, 'a.com', 'strict');
  expect(siteLevelOf(s, 'a.com')).toBe('strict');
  expect(DEFAULT_SETTINGS.siteLevels).toEqual({});
  s = setSiteLevel(s, 'a.com', 'standard');
  expect(siteLevelOf(s, 'a.com')).toBe('standard');
  expect(siteLevelOf(s, null)).toBe('standard');
  expect(siteLevelOf(s, 'constructor')).toBe('standard');
});
