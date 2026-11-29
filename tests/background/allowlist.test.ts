import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { isSiteEnabled, setSiteEnabled } from '../../src/background/allowlist';

test('pausing adds domain once; resuming removes it', () => {
  let s = setSiteEnabled(DEFAULT_SETTINGS, 'youtube.com', false);
  s = setSiteEnabled(s, 'youtube.com', false);
  expect(s.allowlist).toEqual(['youtube.com']);
  expect(isSiteEnabled(s, 'youtube.com')).toBe(false);
  expect(setSiteEnabled(s, 'youtube.com', true).allowlist).toEqual([]);
});
test('does not mutate input', () => {
  const s = { ...DEFAULT_SETTINGS, allowlist: [] };
  setSiteEnabled(s, 'a.com', false);
  expect(s.allowlist).toEqual([]);
});
