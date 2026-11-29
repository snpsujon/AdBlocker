import { DEFAULT_SETTINGS, mergeSettings } from '../../src/shared/settings';

test('undefined / garbage → defaults', () => {
  expect(mergeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  expect(mergeSettings('nope')).toEqual(DEFAULT_SETTINGS);
});
test('keeps valid fields, replaces wrong types field-by-field', () => {
  const s = mergeSettings({ protectionEnabled: false, theme: 'neon', allowlist: ['a.com', 5], customRules: 7 });
  expect(s.protectionEnabled).toBe(false);
  expect(s.theme).toBe('system');
  expect(s.allowlist).toEqual(['a.com']);
  expect(s.customRules).toBe('');
});
test('drops filter ids not in the catalog, dedupes', () => {
  expect(mergeSettings({ enabledFilterIds: [2, 2, 99999, 3] }).enabledFilterIds).toEqual([2, 3]);
});
test('non-array enabledFilterIds → defaults', () => {
  expect(mergeSettings({ enabledFilterIds: 'x' }).enabledFilterIds).toEqual(DEFAULT_SETTINGS.enabledFilterIds);
});
test('ruleUpdatesEnabled defaults to true, rejects wrong types, keeps false', () => {
  expect(mergeSettings({}).ruleUpdatesEnabled).toBe(true);
  expect(mergeSettings({ ruleUpdatesEnabled: 'no' }).ruleUpdatesEnabled).toBe(true);
  expect(mergeSettings({ ruleUpdatesEnabled: false }).ruleUpdatesEnabled).toBe(false);
});
