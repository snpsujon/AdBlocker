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
test('syncEnabled defaults to false (opt-in), keeps true, rejects wrong types', () => {
  expect(mergeSettings({}).syncEnabled).toBe(false);
  expect(mergeSettings({ syncEnabled: true }).syncEnabled).toBe(true);
  expect(mergeSettings({ syncEnabled: 'yes' }).syncEnabled).toBe(false);
});
test('cookieAutoReject defaults to true, keeps false', () => {
  expect(mergeSettings({}).cookieAutoReject).toBe(true);
  expect(mergeSettings({ cookieAutoReject: false }).cookieAutoReject).toBe(false);
  expect(mergeSettings({ cookieAutoReject: 0 }).cookieAutoReject).toBe(true);
});
test('siteLevels keeps only relaxed/strict entries for plausible domains', () => {
  const s = mergeSettings({
    siteLevels: { 'a.com': 'relaxed', 'b.org': 'strict', 'c.net': 'standard', 'd.io': 'max', 'bad domain': 'strict', 'x^$all': 'relaxed', '': 'strict' },
  });
  expect(s.siteLevels).toEqual({ 'a.com': 'relaxed', 'b.org': 'strict' });
  expect(mergeSettings({ siteLevels: ['a.com'] }).siteLevels).toEqual({});
  expect(Object.getPrototypeOf(mergeSettings({}).siteLevels)).toBe(null);
});
