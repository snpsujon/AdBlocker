import { FILTER_CATALOG, DISTRACTION_CATEGORIES, DEFAULT_FILTER_IDS } from '../../src/shared/filters';

test('catalog ids are unique', () => {
  const ids = FILTER_CATALOG.map(f => f.id);
  expect(new Set(ids).size).toBe(ids.length);
});
test('defaults: ads, tracking, url tracking, malware, phishing and every distraction list', () => {
  expect([...DEFAULT_FILTER_IDS].sort((a, b) => a - b)).toEqual([2, 3, 17, 18, 19, 20, 21, 22, 208, 255]);
});
test('each distraction category maps to a catalog entry in the distractions group', () => {
  expect(DISTRACTION_CATEGORIES.map(c => [c.key, c.filterId])).toEqual([
    ['cookies', 18], ['popups', 19], ['widgets', 22], ['appBanners', 20], ['other', 21],
  ]);
  for (const c of DISTRACTION_CATEGORIES)
    expect(FILTER_CATALOG.find(f => f.id === c.filterId)?.group).toBe('distractions');
});
